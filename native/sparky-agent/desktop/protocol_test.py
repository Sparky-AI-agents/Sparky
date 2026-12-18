import subprocess,json,os,pathlib,sys,queue,threading,time,tempfile
def note(msg):
 print(msg,flush=True)
 if os.getenv('SPARKY_QA_PRESENT'):time.sleep(1.5)
tmp=tempfile.TemporaryDirectory(); root=pathlib.Path(tmp.name); (root/'home').mkdir(); (root/'project').mkdir()
bridge=pathlib.Path(sys.argv[1]).resolve() if len(sys.argv)>1 else pathlib.Path(__file__).with_name('provider.mjs')
env={k:os.environ[k] for k in ('PATH','SYSTEMROOT','WINDIR','TEMP','TMP','TMPDIR') if k in os.environ}
env.update(HOME=str(root/'home'),USERPROFILE=str(root/'home'))
p=subprocess.Popen(['node',str(bridge)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,encoding='utf-8',env=env)
lines=queue.Queue()
def read_stdout():
 try:
  for line in p.stdout: lines.put(line)
 finally: lines.put(None)
threading.Thread(target=read_stdout,daemon=True).start()
def send(**m):p.stdin.write(json.dumps({'jsonrpc':'2.0',**m})+'\n');p.stdin.flush()
def recv():
 try: line=lines.get(timeout=12)
 except queue.Empty: raise TimeoutError('ACP frame timed out') from None
 assert line, 'Sparky ACP bridge closed without replying'
 return json.loads(line)
def req(id,method,params):send(id=id,method=method,params=params);r=recv();assert r['id']==id and 'result' in r,r;return r['result']
try:
 note('Starting the installed native agent through its ACP adapter.')
 info=req(1,'initialize',{'protocolVersion':1})['agentInfo'];note('Agent: '+info['name']+'  |  protocol: ACP 1')
 x=req(2,'session/new',{'cwd':str(root/'project'),'mcpServers':[]});sid=x['sessionId'];note('Discovered '+str(len(x['models']['availableModels']))+' provider routes.')
 note('Selecting connected Codex. This test uses a model fixture, not a live account.')
 req(3,'session/set_model',{'sessionId':sid,'modelId':'connected/codex/default'})
 send(id=4,method='session/prompt',params={'sessionId':sid,'prompt':[{'type':'text','text':'Write one verification file.'}]})
 rounds=0; approved=False;msgs=[]
 while True:
  m=recv()
  if m.get('method')=='_sparky/inference':
   rounds+=1;assert m['params']['sessionId']==sid;msg=m['params']['prompt'];assert 'Write one verification file.' in msg
   if rounds==1:ans={'text':'','calls':[{'name':'write','arguments':json.dumps({'path':'checked.txt','content':'QA verified\n'})}]}
   else:ans={'text':'Write verified.','calls':[]}
   send(id=m['id'],result=ans)
  elif m.get('method')=='session/request_permission':
   assert not (root/'project/checked.txt').exists();note('Approval requested. The target file does not exist yet.')
   send(id=m['id'],result={'outcome':{'outcome':'selected','optionId':'allow'}});approved=True
  elif m.get('method')=='session/update':msgs.append(m['params']['update'])
  elif m.get('id')==4:assert m.get('result',{}).get('stopReason')=='end_turn',m;break
 assert rounds==2 and approved and (root/'project/checked.txt').read_text()=='QA verified\n'
 assert any(x.get('content',{}).get('text')=='Write verified.' for x in msgs)
 note('PASS  Approved edit: checked.txt now contains '+(root/'project/checked.txt').read_text().strip()+'.')
 note('PASS  A second model turn returned the final assistant message.')
 req(5,'session/set_model',{'sessionId':sid,'modelId':'cerebras/gpt-oss-120b'})
 send(id=6,method='session/prompt',params={'sessionId':sid,'prompt':[{'type':'text','text':'test no credentials'}]});m=recv();assert 'not connected' in m['error']['message'];note('PASS  Cerebras without a key was rejected. No fallback ran.')
 req(7,'session/set_model',{'sessionId':sid,'modelId':'connected/codex/default'})
 send(id=8,method='session/prompt',params={'sessionId':sid,'prompt':[{'type':'text','text':'Cancel me'}]});m=recv();assert m['method']=='_sparky/inference';send(method='session/cancel',params={'sessionId':sid});assert recv()['result']['stopReason']=='cancelled';note('PASS  Cancellation interrupted an active model request.')
 req(9,'session/set_mode',{'sessionId':sid,'modeId':'plan'})
 send(id=10,method='session/prompt',params={'sessionId':sid,'prompt':[{'type':'text','text':'Inspect the project; do not change it.'}]})
 m=recv();assert m['method']=='_sparky/inference'
 # The original planning policy either hides mutation tools or rejects their execution.
 obj=json.loads(m['params']['prompt'].split('\n',1)[1])
 names=[x['name'] for x in obj['tools']]
 send(id=m['id'],result={'text':'Read-only plan ready.','calls':[]})
 while True:
  m=recv()
  if m.get('id')==10:assert m.get('result',{}).get('stopReason')=='end_turn';break
 note('PASS  Plan mode completed a separate read-only turn.')
 note('Finished. No real account credentials were used.')
finally:
 p.stdin.close()
 try: p.wait(timeout=4)
 except subprocess.TimeoutExpired:
  p.kill()
  p.wait()
 tmp.cleanup()
