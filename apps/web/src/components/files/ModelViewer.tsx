import { modelPreviewFormat, type ModelPreviewFormat } from "@sparky/shared/filePreview";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  Box3,
  BufferGeometry,
  DirectionalLight,
  DoubleSide,
  LoadingManager,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  PerspectiveCamera,
  PMREMGenerator,
  Points,
  PointsMaterial,
  Scene,
  Sphere,
  Texture,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

import { base64Bytes } from "~/lib/base64";
import { observeResize } from "~/lib/observeResize";

import { FileSurfaceLoading } from "./fileSurfaceChrome";

/** STL and PLY carry bare geometry, so it needs a material and normals of its own. */
function geometryObject(geometry: BufferGeometry, points: boolean): Object3D {
  const vertexColors = geometry.hasAttribute("color");
  const color = vertexColors ? 0xffffff : 0x9ca3af;
  if (points) {
    return new Points(
      geometry,
      new PointsMaterial({ color, vertexColors, size: 2, sizeAttenuation: false }),
    );
  }
  if (!geometry.hasAttribute("normal")) geometry.computeVertexNormals();
  return new Mesh(
    geometry,
    new MeshStandardMaterial({ color, vertexColors, roughness: 0.6, side: DoubleSide }),
  );
}

async function parseModel(
  format: ModelPreviewFormat,
  data: ArrayBuffer,
  manager: LoadingManager,
): Promise<Object3D> {
  switch (format) {
    case "glb":
    case "gltf": {
      const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
        import("three/addons/loaders/GLTFLoader.js"),
        import("three/addons/libs/meshopt_decoder.module.js"),
      ]);
      const loader = new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder);
      return (await loader.parseAsync(data, "")).scene;
    }
    case "obj": {
      const { OBJLoader } = await import("three/addons/loaders/OBJLoader.js");
      return new OBJLoader(manager).parse(new TextDecoder().decode(data));
    }
    case "fbx": {
      const { FBXLoader } = await import("three/addons/loaders/FBXLoader.js");
      return new FBXLoader(manager).parse(data, "");
    }
    case "usdz": {
      const { USDLoader } = await import("three/addons/loaders/USDLoader.js");
      return new USDLoader(manager).parse(data);
    }
    case "stl": {
      const { STLLoader } = await import("three/addons/loaders/STLLoader.js");
      // STL is Z-up by convention.
      return geometryObject(new STLLoader(manager).parse(data).rotateX(-Math.PI / 2), false);
    }
    case "ply": {
      const { PLYLoader } = await import("three/addons/loaders/PLYLoader.js");
      const geometry = new PLYLoader(manager).parse(data);
      // Textured faces come back without an index; a point cloud has neither.
      return geometryObject(geometry, !geometry.index && !geometry.hasAttribute("uv"));
    }
  }
}

function disposeModel(model: Object3D) {
  model.traverse((object) => {
    const { geometry, material } = object as Partial<Mesh>;
    geometry?.dispose();
    for (const entry of [material].flat()) {
      if (!entry) continue;
      for (const value of Object.values(entry)) if (value instanceof Texture) value.dispose();
      entry.dispose();
    }
  });
}

/** Draws only when the view changes, so an idle model costs no GPU time. */
function showModel(
  container: HTMLElement,
  model: Object3D,
  manager: LoadingManager,
  interactive: boolean,
) {
  const bounds = new Box3().setFromObject(model);
  if (bounds.isEmpty()) throw new Error("The model has no geometry.");
  const sphere = bounds.getBoundingSphere(new Sphere());
  model.position.sub(sphere.center);
  const radius = sphere.radius || 1;

  const renderer = new WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  const canvas = renderer.domElement;
  canvas.className = "block size-full";
  container.append(canvas);

  const camera = new PerspectiveCamera(40, 1, radius / 100, radius * 100);
  camera.position.set(1, 0.7, 1).setLength((radius / Math.sin((20 * Math.PI) / 180)) * 1.1);
  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  const environment = pmrem.fromScene(new RoomEnvironment(), 0.04);
  pmrem.dispose();
  scene.environment = environment.texture;
  const light = new DirectionalLight(0xffffff, 1.5);
  light.position.set(1, 1, 1);
  camera.add(light);
  scene.add(camera, model);

  const render = () => renderer.render(scene, camera);
  const controls = new OrbitControls(camera, canvas);
  controls.enableZoom = interactive;
  controls.enablePan = interactive;
  // Inline, the wheel and vertical swipes still scroll the conversation.
  if (!interactive) canvas.style.touchAction = "pan-y";
  controls.addEventListener("change", render);
  const stopObservingResize = observeResize(container, () => {
    const { clientWidth, clientHeight } = container;
    if (!clientWidth || !clientHeight) return;
    renderer.setSize(clientWidth, clientHeight, false);
    camera.aspect = clientWidth / clientHeight;
    camera.updateProjectionMatrix();
    render();
  });
  // FBX and USDZ textures finish loading after the model is returned.
  manager.onLoad = render;

  return () => {
    manager.onLoad = () => undefined;
    stopObservingResize();
    controls.dispose();
    disposeModel(model);
    environment.dispose();
    renderer.dispose();
    // Browsers cap live WebGL contexts, and disposing alone does not release one.
    renderer.forceContextLoss();
    canvas.remove();
  };
}

export default function ModelViewer(props: {
  readonly src: string;
  readonly name: string;
  readonly interactive: boolean;
  readonly onError: () => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const fail = useEffectEvent(() => props.onError());
  const { src, name, interactive } = props;

  // oxlint-disable-next-line sparky/no-unreasoned-state-sync -- loads the file into a WebGL canvas and releases both on cleanup
  useEffect(() => {
    const element = container.current;
    const format = modelPreviewFormat(name);
    if (!element || !format) return;
    const controller = new AbortController();
    const objectUrls: string[] = [];
    let dispose: (() => void) | undefined;
    const manager = new LoadingManager();
    // A model file must not make the client request other addresses; only embedded data loads.
    // Desktop cannot fetch `data:`, so base64 payloads become blob URLs.
    manager.setURLModifier((url) => {
      if (url.startsWith("blob:")) return url;
      const base64 = /^data:[^,]*;base64,/i.exec(url);
      if (!base64) return "data:,";
      const objectUrl = URL.createObjectURL(new Blob([base64Bytes(url.slice(base64[0].length))]));
      objectUrls.push(objectUrl);
      return objectUrl;
    });
    void (async () => {
      const response = await fetch(src, { signal: controller.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const model = await parseModel(format, await response.arrayBuffer(), manager);
      if (controller.signal.aborted) return disposeModel(model);
      dispose = showModel(element, model, manager, interactive);
      setReady(true);
    })().catch(() => {
      if (!controller.signal.aborted) fail();
    });
    return () => {
      controller.abort();
      dispose?.();
      for (const url of objectUrls) URL.revokeObjectURL(url);
    };
  }, [src, name, interactive]);

  return (
    <div ref={container} role="img" aria-label={name} className="relative size-full min-h-0">
      {!ready && <FileSurfaceLoading className="absolute inset-0" />}
    </div>
  );
}
