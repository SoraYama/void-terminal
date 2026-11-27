'use client';
import {useCallback,useEffect,useLayoutEffect,useRef,type RefObject} from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {X,BookOpen,ArrowRight} from '@phosphor-icons/react';
import type {Citation,SourceResult} from '../lib/contracts';
import {safeUrl} from '../lib/client';
import {text,typeNames} from '../lib/i18n';
import {BranchNote} from './branch-note';
import {ContextWarning} from './context-warning';
import {Ornament} from './ui';
interface Props {source:Citation|null;setSource:(s:Citation|null)=>void;sourceFocus:RefObject<HTMLElement|null>;sourceInfo:SourceResult|null;sourceLoading:boolean;sourceError:string;t:ReturnType<typeof text>;zh:boolean;openDocument:(id:string,snapshotId?:string)=>Promise<void>;docked?:boolean}
export function SourceDrawer({source,setSource,sourceFocus,sourceInfo,sourceLoading,sourceError,t,zh,openDocument,docked=false}:Props){
 const asideRef=useRef<HTMLElement>(null);
 const restoreFocus=useCallback(()=>{
  const trigger=sourceFocus.current?.dataset.sourceTrigger;
  requestAnimationFrame(()=>{
   if(trigger)window.document.querySelector<HTMLElement>(`[data-source-trigger="${trigger}"]`)?.focus();
   else sourceFocus.current?.focus();
  });
 },[sourceFocus]);
 useEffect(()=>{
  if(!docked||!source)return;
  const onKeyDown=(event:KeyboardEvent)=>{
   if(event.defaultPrevented||event.key!=='Escape')return;
   if(window.document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="listbox"][data-state="open"], [role="menu"][data-state="open"], [data-posture-overlay="true"]'))return;
   event.preventDefault();
   setSource(null);
   restoreFocus();
  };
  window.addEventListener('keydown',onKeyDown);
  return()=>window.removeEventListener('keydown',onKeyDown);
 },[docked,source,setSource,restoreFocus]);
 useLayoutEffect(()=>{
  if(docked&&asideRef.current)asideRef.current.scrollTop=0;
 },[docked,source?.id]);
 const body=<>
  <Ornament/>
  <h3>{zh?'原文节选':'Original passage'}</h3>
  <ContextWarning metadata={sourceInfo?.source.metadata||source?.metadata} locale={zh?'zh-CN':'en'}/>
  <blockquote>{source?.text}</blockquote>
  {sourceLoading&&<p role="status">{t.loading}</p>}
  {sourceError&&<p className="inline-error" role="alert">{sourceError}</p>}
  {sourceInfo&&<><h3>{t.context}</h3>{sourceInfo.context.map(c=><div className="context-block" key={c.id}><BranchNote metadata={c.metadata} locale={zh?'zh-CN':'en'}/><p>{c.speaker&&<strong>{c.speaker}: </strong>}{c.text}</p></div>)}{sourceInfo.related.length>0&&<section className="related-sources"><h3>{zh?'关联记录':'Related records'}</h3>{sourceInfo.related.map(item=><div key={item.id}><button className="source-mini" onClick={()=>{void openDocument(item.id,item.snapshotId);setSource(null)}}><BookOpen size={17}/>{item.title}<ArrowRight size={16}/></button><BranchNote metadata={item.metadata} locale={zh?'zh-CN':'en'}/></div>)}</section>}</>}
  <Ornament/>
  <dl className="metadata"><dt>{zh?'内容类型':'Type'}</dt><dd>{source&&(zh?typeNames[source.type]:source.type)}</dd><dt>{zh?'语言':'Language'}</dt><dd>{source?.language}</dd><dt>{zh?'快照':'Snapshot'}</dt><dd>{source?.snapshotId}</dd><dt>{zh?'版本':'Version'}</dt><dd>{source?.gameVersion||(zh?'未标注':'Unspecified')}</dd><dt>{zh?'来源路径':'Source path'}</dt><dd>{source?.path}</dd><dt>{zh?'定位':'Locator'}</dt><dd>{source?.locator}</dd></dl>
  <button className="primary" onClick={()=>{if(source)void openDocument(source.documentId,source.snapshotId);setSource(null)}}>{t.readOriginal}<ArrowRight size={20}/></button>
  {source&&safeUrl(source.sourceUrl)&&<a className="external-link" href={safeUrl(source.sourceUrl)} target="_blank" rel="noopener noreferrer">{zh?'查看上游来源':'View upstream source'} ↗</a>}
 </>;
 if(docked){
  if(!source)return null;
  return (
   <aside ref={asideRef} className="source-drawer source-drawer-docked" role="complementary" aria-label={t.sourcePaneRegion} data-source-docked="true">
    <div className="source-drawer-header">
     <h2>{t.sources}</h2>
     <button type="button" className="dialog-close" aria-label={t.sourcePaneClose} onClick={()=>{setSource(null);restoreFocus()}}><X size={25}/></button>
    </div>
    <p className="muted">{`[${source.citation}] ${source.title}`}</p>
    {body}
   </aside>
  );
 }
 return (<Dialog.Root open={!!source} onOpenChange={v=>{if(!v)setSource(null)}}><Dialog.Portal><Dialog.Overlay className="overlay"/><Dialog.Content className="source-drawer" onCloseAutoFocus={e=>{e.preventDefault();restoreFocus()}}><Dialog.Title>{t.sources}</Dialog.Title><Dialog.Description className="muted">{source&&`[${source.citation}] ${source.title}`}</Dialog.Description><Dialog.Close className="dialog-close" aria-label={t.close}><X size={25}/></Dialog.Close>{body}</Dialog.Content></Dialog.Portal></Dialog.Root>);
}
