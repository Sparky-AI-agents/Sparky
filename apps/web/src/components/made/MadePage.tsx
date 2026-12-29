import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, OrchestrationV2ListMadeItemsInput } from "@sparky/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react";
import { SparklesIcon } from "lucide-react";
import { useState } from "react";

import type { ExpandedImagePreview } from "~/components/chat/ExpandedImagePreview";
import { ExpandedImageDialog } from "~/components/chat/ExpandedImageDialog";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { SidebarInset } from "~/components/ui/sidebar";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "~/components/WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "~/components/WorkspacePageContainer";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { isElectron } from "~/env";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { madeItems } from "~/state/made";
import { useDebouncedValue } from "~/state/queries";

import { MadeItemRow } from "./MadeItemRow";
import type { MadeKindFilter } from "./madeKinds";

const SEARCH_DEBOUNCE_MS = 250;

export function MadePage() {
  const gt = useGT();
  const environmentId = usePrimaryEnvironmentId();
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState<MadeKindFilter>("all");
  // One entry per page loaded so far; each is the cursor that page starts from.
  const [cursors, setCursors] = useState<ReadonlyArray<string | null>>([null]);
  const [preview, setPreview] = useState<ExpandedImagePreview | null>(null);
  const query = useDebouncedValue(search.trim(), SEARCH_DEBOUNCE_MS);
  const filtered = query !== "" || kind !== "all";
  const filters: ReadonlyArray<{ readonly value: MadeKindFilter; readonly label: string }> = [
    { value: "all", label: gt`All` },
    { value: "video", label: gt`Videos` },
    { value: "image", label: gt`Pictures` },
    { value: "audio", label: gt`Sounds` },
    { value: "app", label: gt`Apps and games` },
    { value: "document", label: gt`Documents` },
    { value: "web", label: gt`Web pages` },
  ];

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="relative flex min-h-0 flex-1">
        <div className="@container/made flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background">
          <WorkspacePageHeader electron={isElectron} className="relative bg-background">
            <WorkspaceBreadcrumb ariaLabel={gt`Made for you breadcrumb`}>
              <WorkspaceBreadcrumbItem current>
                <h1 className="truncate">{gt`Made for you`}</h1>
              </WorkspaceBreadcrumbItem>
            </WorkspaceBreadcrumb>
          </WorkspacePageHeader>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <WorkspacePageContainer width="expanded" className="min-h-full gap-4">
              <p className="text-sm text-muted-foreground">
                {gt`Files and pages your agents made, across all your chats.`}
              </p>
              <Input
                type="search"
                value={search}
                placeholder={gt`Search what your agents made`}
                aria-label={gt`Search what your agents made`}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setCursors([null]);
                }}
              />
              <div role="group" aria-label={gt`Filter by kind`} className="flex flex-wrap gap-1.5">
                {filters.map((filter) => (
                  <Button
                    key={filter.value}
                    size="sm"
                    variant={kind === filter.value ? "secondary" : "ghost"}
                    aria-pressed={kind === filter.value}
                    onClick={() => {
                      setKind(filter.value);
                      setCursors([null]);
                    }}
                  >
                    {filter.label}
                  </Button>
                ))}
              </div>
              {environmentId === null ? (
                <p className="text-sm text-muted-foreground">
                  {gt`Connect an environment to see what your agents made.`}
                </p>
              ) : (
                cursors.map((cursor) => (
                  <MadeItemsPage
                    key={cursor ?? "first"}
                    environmentId={environmentId}
                    kind={kind}
                    query={query}
                    cursor={cursor}
                    isLast={cursor === cursors[cursors.length - 1]}
                    filtered={filtered}
                    onLoadMore={(next) =>
                      setCursors((current) =>
                        current.includes(next) ? current : [...current, next],
                      )
                    }
                    onPreview={setPreview}
                  />
                ))
              )}
              {preview !== null ? (
                <ExpandedImageDialog preview={preview} onClose={() => setPreview(null)} />
              ) : null}
            </WorkspacePageContainer>
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}

function pageInput(
  kind: MadeKindFilter,
  query: string,
  cursor: string | null,
): OrchestrationV2ListMadeItemsInput {
  return {
    kind,
    ...(query === "" ? {} : { query }),
    ...(cursor === null ? {} : { cursor }),
  };
}

function MadeItemsPage({
  environmentId,
  kind,
  query,
  cursor,
  isLast,
  filtered,
  onLoadMore,
  onPreview,
}: {
  readonly environmentId: EnvironmentId;
  readonly kind: MadeKindFilter;
  readonly query: string;
  readonly cursor: string | null;
  readonly isLast: boolean;
  readonly filtered: boolean;
  readonly onLoadMore: (cursor: string) => void;
  readonly onPreview: (preview: ExpandedImagePreview) => void;
}) {
  const gt = useGT();
  const result = useAtomValue(madeItems({ environmentId, input: pageInput(kind, query, cursor) }));
  const page = AsyncResult.getOrElse(result, () => null);
  if (page === null) {
    return (
      <p className="text-sm text-muted-foreground">
        {AsyncResult.isFailure(result) ? gt`Could not load what your agents made.` : gt`Loading…`}
      </p>
    );
  }
  const next = page.nextCursor;
  return (
    <div className="flex flex-col gap-2">
      {page.items.length === 0 && cursor === null ? (
        <div className="flex flex-col items-center gap-2 py-12 text-center">
          <SparklesIcon aria-hidden className="size-6 text-muted-foreground" />
          <p className="text-sm font-medium text-foreground">
            {filtered ? gt`Nothing matches` : gt`Nothing made yet`}
          </p>
          <p className="max-w-sm text-sm text-muted-foreground">
            {filtered
              ? gt`Try another search or kind.`
              : gt`Files your agents show in a reply, and pages they publish, appear here.`}
          </p>
        </div>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {page.items.map((item) => (
            <MadeItemRow
              key={item.key}
              item={item}
              environmentId={environmentId}
              onPreview={onPreview}
            />
          ))}
        </ul>
      )}
      {isLast && next !== null ? (
        <div className="flex justify-center">
          <Button variant="outline" onClick={() => onLoadMore(next)}>
            {gt`Load more`}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
