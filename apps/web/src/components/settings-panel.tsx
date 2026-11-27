'use client';
import {useEffect,useRef,useState} from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {X,Trash,Database,Check,WarningCircle,DownloadSimple,DeviceMobile,ArrowClockwise,Sparkle} from '@phosphor-icons/react';
import type {Locale} from '../lib/contracts';
import type {DeploymentMode} from '../lib/deployment';
import type {DevicePostureSnapshot,PosturePreference} from '../lib/device-posture';
import type {Preferences} from '../lib/preferences';
import type {PwaState} from '../lib/use-pwa';
import {accountErrorText,type AccountFailure,type AccountSummary} from '../lib/account-contracts';
import {chatErrorText} from '../lib/chat-errors';
import {pwaCacheClearedMessage,text} from '../lib/i18n';
import {PostureSwitcher} from './pwa-ui';
import {Ornament} from './ui';
import {ThemedSelect} from './themed-select';
export interface ConnectionTestResult {ok:boolean;model?:string;status?:number;code?:string}
interface Props {deploymentMode:DeploymentMode;settings:boolean;setSettings:(open:boolean)=>void;prefs:Preferences;updatePrefs:(p:Partial<Preferences>)=>void;apiKey:string;setApiKey:(key:string)=>void;testResult:ConnectionTestResult|null;setTestResult:(v:ConnectionTestResult|null)=>void;testing:boolean;connectionTest:()=>Promise<void>;onClearHistory:()=>Promise<void>;setStatusOpen:(v:boolean)=>void;sharedEnabled:boolean;account:AccountSummary|null;accountLoading:boolean;accountError:AccountFailure|null;onAccount:()=>void;posture:DevicePostureSnapshot;onPostureChange:(next:PosturePreference)=>void;pwa:PwaState;onOpenIosGuide:()=>void;busy:boolean;hasUnsentDraft:boolean;hasByokApiKey:boolean;t:ReturnType<typeof text>;zh:boolean}
export function SettingsPanel({deploymentMode,settings,setSettings,prefs,updatePrefs,apiKey,setApiKey,testResult,setTestResult,testing,connectionTest,onClearHistory,setStatusOpen,sharedEnabled,account,accountLoading,accountError,onAccount,posture,onPostureChange,pwa,onOpenIosGuide,busy,hasUnsentDraft,hasByokApiKey,t,zh}:Props){
 const hosted=deploymentMode==='hosted';
 const openGenRef=useRef(0);
 const [installing,setInstalling]=useState(false);
 const [checkingUpdate,setCheckingUpdate]=useState(false);
 const [updateCheckState,setUpdateCheckState]=useState<null|'up-to-date'|'ready'|'failed'>(null);
 const [clearingCache,setClearingCache]=useState(false);
 const [cacheFeedback,setCacheFeedback]=useState<null|{kind:'cleared';count:number}|{kind:'error'}>(null);
 useEffect(()=>{
  openGenRef.current++;
  if(!settings){
   setUpdateCheckState(null);
   setCacheFeedback(null);
  }
 },[settings]);
 async function handleInstall(){
  if(installing)return;
  setInstalling(true);
  try{await pwa.promptInstall()}
  catch{}
  finally{setInstalling(false)}
 }
 async function handleCheckUpdate(){
  if(checkingUpdate||!pwa.swRegistered||!pwa.isOnline)return;
  const gen=openGenRef.current;
  setCheckingUpdate(true);
  setUpdateCheckState(null);
  try{
   const found=await pwa.checkForUpdate();
   if(openGenRef.current===gen)setUpdateCheckState(found?'ready':'up-to-date');
  }catch{
   if(openGenRef.current===gen)setUpdateCheckState('failed');
  }finally{
   setCheckingUpdate(false);
  }
 }
 async function handleClearCache(){
  if(clearingCache)return;
  const gen=openGenRef.current;
  setClearingCache(true);
  setCacheFeedback(null);
  try{
   const count=await pwa.clearOfflineCaches();
   if(openGenRef.current===gen)setCacheFeedback({kind:'cleared',count});
  }catch{
   if(openGenRef.current===gen)setCacheFeedback({kind:'error'});
  }finally{
   setClearingCache(false);
  }
 }
 const failureCode=testResult?.code==='MODEL_TEST_FAILED'?(testResult.status===401||testResult.status===403?'MODEL_AUTH':'MODEL_UNAVAILABLE'):testResult?.code;
 const connectionMessage=testResult?.ok?t.connectionSuccess:failureCode?chatErrorText({message:'',code:failureCode},prefs.locale,deploymentMode):hosted?t.connectionFailed:testResult?.status===400?t.connectionMissingKey:testResult?.status===401||testResult?.status===403?t.connectionKeyRejected:testResult?.status===503?t.connectionUnavailable:t.connectionFailed;
 return <Dialog.Root open={settings} onOpenChange={setSettings}><Dialog.Portal><Dialog.Overlay className="overlay"/><Dialog.Content className="settings-dialog"><Dialog.Title>{t.settings}</Dialog.Title><Dialog.Description className="muted">{t.local}</Dialog.Description><Dialog.Close className="dialog-close" aria-label={t.close}><X size={24}/></Dialog.Close><Ornament/>
  <div className="settings-grid"><label>{t.uiLang}<ThemedSelect label={t.uiLang} value={prefs.locale} onValueChange={value=>updatePrefs({locale:value as Locale})} options={[{value:'zh-CN',label:'简体中文'},{value:'en',label:'English'}]}/></label><label>{t.sourceLang}<ThemedSelect label={t.sourceLang} value={prefs.sourceLanguage} onValueChange={value=>updatePrefs({sourceLanguage:value as Locale})} options={[{value:'zh-CN',label:zh?'中文原文':'Chinese sources'},{value:'en',label:'English sources'}]}/></label><label>{t.theme}<ThemedSelect label={t.theme} value={prefs.theme} onValueChange={value=>updatePrefs({theme:value as Preferences['theme']})} options={[{value:'light',label:t.light},{value:'dark',label:t.dark},{value:'system',label:t.system}]}/></label></div>
  <p className="muted model-help">{t.sourceLangHelp}</p>
  {hosted?<section className="model-help account-settings-help" aria-label={zh?'账户与额度':'Account & credits'}>
   <p>{accountLoading&&!account?(zh?'正在读取账户…':'Loading your account…'):accountError?accountErrorText(accountError,zh):account?.enabled===false?accountErrorText({code:'AUTH_DISABLED',message:''},zh):account?.authenticated&&account.credits?(zh?`可用额度 ${account.credits.available}，处理中占用 ${account.credits.held}。`:`${account.credits.available} credits available; ${account.credits.held} held for research.`):(zh?'登录受邀邮箱后即可开始考据。':'Sign in with an invited email to start research.')}</p>
   {account?.costs&&<p>{zh?`普通考据 ${account.costs.standard} 额度 / 次，深入考据 ${account.costs.deep} 额度 / 次。`:`Standard research: ${account.costs.standard} credit. Deep research: ${account.costs.deep} credits.`}</p>}
   {!sharedEnabled&&<p>{zh?'考据服务暂未就绪，账户额度会保留。':'Research is temporarily unavailable. Your account credits are retained.'}</p>}
   <button onClick={onAccount}>{account?.authenticated?(zh?'查看额度':'View credits'):(zh?'登录':'Sign in')}</button>
   <p className="model-privacy">{zh?'提问时，问题、对话和相关原文会经本站发送给模型服务。账户保存额度与用量记录，对话历史保存在此设备。':'Questions, conversation and relevant source text are sent through this site to the model provider. Your account stores credit and usage records; conversation history is stored on this device.'}</p>
  </section>:<section className="model-settings" aria-label={zh?'自定义模型服务':'Custom model provider'}><p className="muted model-help">{zh?'使用 OpenAI 兼容接口，模型需支持流式输出与工具调用。留空使用站点默认配置。':'Use an OpenAI-compatible API with streaming and tool calls. Blank fields use the site defaults.'}</p><label className="model-field">Base URL<input aria-label="Base URL" aria-describedby="model-base-help" type="url" autoComplete="off" spellCheck={false} maxLength={2048} value={prefs.modelBaseUrl||''} onChange={e=>{setApiKey('');updatePrefs({modelBaseUrl:e.target.value})}} placeholder="https://api.example.com/v1"/><small id="model-base-help" className="muted">{zh?'填写公网 HTTPS 接口前缀；勿包含 Key、账号密码或 /chat/completions。更换地址会清空当前 Key。':'Public HTTPS API prefix; no key, credentials, or /chat/completions. Changing it clears your key.'}</small></label><label className="model-field">{zh?'模型名称（Model name）':'Model name'}<input autoComplete="off" spellCheck={false} maxLength={200} value={prefs.modelName||''} onChange={e=>updatePrefs({modelName:e.target.value})} placeholder={zh?'例如供应商提供的模型 ID':'Model ID supplied by your provider'}/></label><label className="key-label">{t.key}<input aria-label={t.key} aria-describedby="model-key-note" type="password" autoComplete="off" spellCheck={false} value={apiKey} onChange={e=>{setApiKey(e.target.value);setTestResult(null)}} placeholder="sk-…"/><small id="model-key-note" className="muted">{t.keyNote}</small></label><p className="model-privacy">{zh?'Key 仅保存在当前页面内存；Base URL 和模型名保存在此设备。调用会把 Key 经本站服务器转发给所选模型服务，同时发送问题、对话和相关原文。请只使用信任的站点与模型服务；运营者技术上能够接触转发的 Key。':'Your key stays in page memory; the endpoint and model name are saved on this device. Requests pass your key through this server to your chosen provider, together with questions, conversation and relevant source text. Use a trusted site and provider; the operator can technically access the forwarded key.'}</p></section>}
  <div className="settings-actions"><button className="primary" disabled={testing||(!hosted&&!apiKey)||(hosted&&!sharedEnabled)} onClick={()=>void connectionTest()}>{testing?t.loading:t.test}</button>{!hosted&&<button onClick={()=>{setApiKey('');setTestResult(null)}}>{t.clearKey}</button>}</div>
  {testResult&&<p role="status" className="connection-result">{testResult.ok?<Check size={16} aria-hidden="true"/>:<WarningCircle size={16} aria-hidden="true"/>}<span>{testResult.model&&<>{testResult.model} · </>}{connectionMessage}</span></p>}
  <p className="model-test-note muted">{hosted?(zh?'连接测试不会生成内容，也不会消耗账户额度。':'Connection tests do not generate content or spend account credits.'):(zh?'连接测试仅检查模型列表，不会生成内容，也不保证该模型支持工具调用；部分服务不提供列表，可直接尝试提问。':'The test checks the model list without generation; it does not verify tool support. Some providers omit this endpoint; you can still try asking a question.')}</p><Ornament/>
  <section className="settings-section posture-settings" aria-labelledby="settings-posture-heading">
   <h3 id="settings-posture-heading">{t.postureSectionTitle}</h3>
   <p className="muted settings-section-desc">{t.postureSectionDesc}</p>
   <PostureSwitcher preference={posture.preference} snapshot={posture} locale={prefs.locale} t={t} onChange={onPostureChange}/>
  </section>
  <Ornament/>
  <section className="settings-section pwa-settings" aria-labelledby="settings-pwa-heading">
   <h3 id="settings-pwa-heading">{t.pwaSettingsTitle}</h3>
   <p className="muted settings-section-desc">{t.pwaSettingsDesc}</p>
   <dl className="pwa-status-grid">
    <dt>{t.pwaStatusLabel}</dt>
    <dd>{pwa.isStandalone?t.pwaStatusStandalone:t.pwaStatusBrowser}</dd>
    <dt>{t.pwaSwStatusLabel}</dt>
    <dd>{pwa.swRegistered?t.pwaSwReady:t.pwaSwInactive}</dd>
   </dl>
   <div className="settings-actions pwa-settings-actions">
    {pwa.isStandalone?<span className="pwa-settings-badge"><Check size={16} aria-hidden="true"/>{t.pwaInstalled}</span>:pwa.canPromptInstall?<button type="button" className="primary" disabled={installing} onClick={()=>void handleInstall()}><DownloadSimple size={17} aria-hidden="true"/>{t.pwaInstallCta}</button>:pwa.installPlatform==='ios-safari'?<button type="button" onClick={onOpenIosGuide}><DeviceMobile size={17} aria-hidden="true"/>{t.pwaReopenGuide}</button>:<span className="muted pwa-settings-feedback">{t.pwaInstallUnavailable}</span>}
    {pwa.updateAvailable?<button type="button" className="primary" disabled={busy} onClick={pwa.applyUpdate}><Sparkle size={17} aria-hidden="true"/>{t.pwaUpdateNow}</button>:<button type="button" disabled={checkingUpdate||!pwa.swRegistered||!pwa.isOnline} onClick={()=>void handleCheckUpdate()}><ArrowClockwise size={17} aria-hidden="true"/>{checkingUpdate?t.pwaUpdateChecking:t.pwaCheckUpdate}</button>}
    <button type="button" disabled={clearingCache} onClick={()=>void handleClearCache()}><Trash size={17} aria-hidden="true"/>{clearingCache?t.pwaClearingCache:t.pwaClearCache}</button>
   </div>
   {pwa.updateAvailable&&busy&&<p className="pwa-settings-feedback muted" aria-live="polite">{t.pwaUpdateDeferredBusy}</p>}
   {pwa.updateAvailable&&!busy&&hasUnsentDraft&&<p className="pwa-settings-warn" aria-live="polite">{t.pwaUpdateWarnDraft}</p>}
   {pwa.updateAvailable&&!busy&&hasByokApiKey&&<p className="pwa-settings-warn" aria-live="polite">{t.pwaUpdateWarnApiKey}</p>}
   {updateCheckState&&<p className="pwa-settings-feedback muted" aria-live="polite">{updateCheckState==='ready'?t.pwaUpdateReadyStatus:updateCheckState==='up-to-date'?t.pwaUpdateUpToDate:t.pwaUpdateCheckFailed}</p>}
   {cacheFeedback&&<p className={cacheFeedback.kind==='error'?'pwa-settings-warn':'pwa-settings-feedback muted'} aria-live="polite">{cacheFeedback.kind==='cleared'?pwaCacheClearedMessage(cacheFeedback.count,prefs.locale):t.pwaCacheClearError}</p>}
   <p className="muted pwa-cache-note">{t.pwaClearCacheNote}</p>
  </section>
  <Ornament/>
  <div className="settings-actions"><button className="danger" disabled={hosted&&!account?.authenticated} onClick={onClearHistory}><Trash size={18}/>{t.clear}</button><button onClick={()=>{setSettings(false);setStatusOpen(true)}}><Database size={18}/>{t.status}</button></div>
 </Dialog.Content></Dialog.Portal></Dialog.Root>;
}
