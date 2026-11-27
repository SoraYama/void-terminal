'use client';
import {useEffect,useLayoutEffect,useRef,useState,useCallback,type UIEvent} from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {MagnifyingGlass,SquaresFour,Check,CaretLeft,CaretRight,ArrowClockwise} from '@phosphor-icons/react';
import {ThemedSelect} from '../themed-select';
import {Emblem} from '../ui';
import {archiveDetailKey,resolvedListKey,type ArchiveCache} from '../../lib/archive-session';
import {request} from '../../lib/client';
import type {Locale} from '../../lib/contracts';
import type {DevicePostureSnapshot} from '../../lib/device-posture';
import {readMuseumQuery,listQuery,museumUrl,itemCategories,weaponTypes,type MuseumQuery,type ItemListResult,type ItemResult} from '../../lib/items';
import {ItemImage,Rarity,categoryIcons,categoryNames} from './item-image';
import {
 ItemDetail,
 getItemDetailUiState,
 itemDetailStateKey,
 preserveDuoPostureInUrl,
 resolveMuseumDetailMode,
 resolveMuseumScrollTarget,
 setItemDetailUiState,
 type ItemDetailUiState,
 type MuseumDetailMode,
} from './item-detail';
import './museum.css';

export {
 getItemDetailUiState,
 itemDetailStateKey,
 preserveDuoPostureInUrl,
 resolveMuseumDetailMode,
 resolveMuseumScrollTarget,
 setItemDetailUiState,
 type ItemDetailUiState,
 type MuseumDetailMode,
};

export function areMuseumQueriesEqual(
 a:MuseumQuery|null|undefined,
 b:MuseumQuery|null|undefined,
):boolean{
 if(a===b)return true;
 if(!a||!b)return false;
 const weaponTypeA=a.category==='weapon'?a.weaponType:'';
 const weaponTypeB=b.category==='weapon'?b.weaponType:'';
 return (
  a.q.slice(0,500)===b.q.slice(0,500)
  &&a.category===b.category
  &&a.rarity===b.rarity
  &&weaponTypeA===weaponTypeB
  &&a.includeInternal===b.includeInternal
  &&a.sort===b.sort
  &&a.page===b.page
  &&a.item===b.item
  &&a.snapshotId===b.snapshotId
 );
}

interface Props {cache?:ArchiveCache<ItemListResult,ItemResult>;locale:Locale;language:Locale;posture?:DevicePostureSnapshot;onOpenDocument:(id:string,snapshotId:string)=>void;onAsk:(name:string,id:string,snapshotId:string)=>void}
export function MuseumWorkspace({locale,language,posture,onOpenDocument,onAsk,cache}:Props){
 const zh=locale==='zh-CN';
 const [initial]=useState(()=>{const query=cache?.visited&&typeof window!=='undefined'&&window.location.pathname==='/museum'?readMuseumQuery(window.location.search):null;const list=cache?.lists.get(query?listQuery(query,language).toString():'')||null;return {query,list,result:cache?.details.get(archiveDetailKey(language,query?.snapshotId||list?.snapshotId||'',query?.item||''))||null}});
 const [query,setQuery]=useState<MuseumQuery|null>(initial.query),[search,setSearch]=useState(initial.query?.q||''),[fallbackNarrow,setFallbackNarrow]=useState(()=>!!initial.query&&typeof matchMedia==='function'&&matchMedia('(max-width: 859px)').matches),[listResponse,setList]=useState<ItemListResult|null>(initial.list),[result,setResult]=useState<ItemResult|null>(initial.result),[loading,setLoading]=useState(!initial.list),[error,setError]=useState(''),[detailError,setDetailError]=useState<{key:string;message:string}|null>(null),[retry,setRetry]=useState(0);
 const detailMode:MuseumDetailMode=posture?resolveMuseumDetailMode(posture.posture,posture.width):fallbackNarrow?'dialog':'dual-pane';
 const postureReady=!posture||posture.width>0;
 const detailModeRef=useRef<MuseumDetailMode>(detailMode);detailModeRef.current=detailMode;
 const postureReadyRef=useRef(postureReady);postureReadyRef.current=postureReady;
 const listKey=useRef(initial.query?listQuery(initial.query,language).toString():'');
 const stateRef=useRef(query),listRun=useRef(0),detailRun=useRef(0),lastCard=useRef<HTMLElement|null>(null),grid=useRef<HTMLDivElement|null>(null),opened=useRef(false),noAutoSelect=useRef(!!initial.query),restoreScroll=useRef<number|null>(null);
 stateRef.current=query;

 const uiStateMapRef=useRef<Map<string,ItemDetailUiState>>(new Map());
 const [,setUiStateVersion]=useState(0);
 const activeDetailEl=useRef<HTMLElement|null>(null);
 const [detailScrollNode,setDetailScrollNode]=useState<HTMLElement|null>(null);
 const prevMountedDetailNodeRef=useRef<HTMLElement|null>(null);
 const restoringScrollRef=useRef(false);
 const expectedRestoredScrollRef=useRef<number|null>(null);
 const lastViewportSizeRef=useRef({
  w:typeof window!=='undefined'?window.innerWidth:0,
  h:typeof window!=='undefined'?window.innerHeight:0,
 });
 const resizingViewportRef=useRef(false);
 const resizeClearRaf1Ref=useRef<number|null>(null);
 const resizeClearRaf2Ref=useRef<number|null>(null);

 const cancelResizeGuardRafs=useCallback(()=>{
  if(resizeClearRaf1Ref.current!==null){
   cancelAnimationFrame(resizeClearRaf1Ref.current);
   resizeClearRaf1Ref.current=null;
  }
  if(resizeClearRaf2Ref.current!==null){
   cancelAnimationFrame(resizeClearRaf2Ref.current);
   resizeClearRaf2Ref.current=null;
  }
 },[]);

 const armViewportResizeGuard=useCallback(()=>{
  resizingViewportRef.current=true;
  if(typeof window!=='undefined'){
   lastViewportSizeRef.current={w:window.innerWidth,h:window.innerHeight};
  }
  cancelResizeGuardRafs();
  if(typeof requestAnimationFrame==='function'){
   resizeClearRaf1Ref.current=requestAnimationFrame(()=>{
    resizeClearRaf1Ref.current=null;
    resizeClearRaf2Ref.current=requestAnimationFrame(()=>{
     resizeClearRaf2Ref.current=null;
     resizingViewportRef.current=false;
    });
   });
  }else{
   resizingViewportRef.current=false;
  }
 },[cancelResizeGuardRafs]);

 const attachDetailScroll=useCallback((node:HTMLElement|null)=>{
  activeDetailEl.current=node;
  setDetailScrollNode(node);
 },[]);

 const update=useCallback((patch:Partial<MuseumQuery>,replace=false)=>{
  const current=stateRef.current;
  if(!current||window.location.pathname!=='/museum')return;
  const next={...current,...patch};
  stateRef.current=next;
  setQuery(next);
  const nextUrl=preserveDuoPostureInUrl(museumUrl(next),window.location.search);
  window.history[replace?'replaceState':'pushState']({...window.history.state,museum:true},'',nextUrl);
 },[]);

 useEffect(()=>{
  if(cache)cache.visited=true;
  const media=matchMedia('(max-width: 859px)');
  const syncMedia=()=>setFallbackNarrow(media.matches);
  syncMedia();
  const initialQuery=readMuseumQuery(window.location.search);
  stateRef.current=initialQuery;
  setQuery(initialQuery);
  setSearch(initialQuery.q);
  const sync=()=>{
   if(window.location.pathname!=='/museum')return;
   const next=readMuseumQuery(window.location.search);
   if(areMuseumQueriesEqual(stateRef.current,next))return;
   stateRef.current=next;
   setQuery(next);
   setSearch(next.q);
   noAutoSelect.current=true;
   if(!next.item)opened.current=false;
  };
  window.addEventListener('popstate',sync);
  media.addEventListener('change',syncMedia);
  return()=>{window.removeEventListener('popstate',sync);media.removeEventListener('change',syncMedia)};
 },[cache]);

 useEffect(()=>{
  if(detailMode!=='dialog')opened.current=false;
 },[detailMode]);

 useEffect(()=>{if(!query||search===query.q)return;const timer=setTimeout(()=>{opened.current=false;noAutoSelect.current=false;update({q:search,page:1,item:''},true);grid.current?.scrollTo(0,0)},250);return()=>clearTimeout(timer)},[search,query,update]);

 const requestKey=query?listQuery(query,language).toString():'';
 const list=cache?.lists.get(requestKey)||(listKey.current===requestKey?listResponse:null);

 useEffect(()=>{if(!requestKey)return;const abort=new AbortController(),id=++listRun.current;setError('');
  const accept=(data:ItemListResult)=>{
   listKey.current=requestKey;setList(data);setLoading(false);
   const current=stateRef.current!;
   const patch:Partial<MuseumQuery>={};
   if(!current.snapshotId&&data.snapshotId)patch.snapshotId=data.snapshotId;
   if(!current.item&&postureReadyRef.current&&detailModeRef.current!=='dialog'&&!noAutoSelect.current&&data.items[0])patch.item=data.items[0].id;
   if(Object.keys(patch).length)update(patch,true);
  };
  const cached=cache?.lists.get(requestKey);if(cached){accept(cached);return}
  setLoading(true);setList(null);
  request<ItemListResult>('/api/items?'+requestKey,{signal:abort.signal}).then(data=>{if(abort.signal.aborted||id!==listRun.current)return;cache?.lists.set(requestKey,data,[resolvedListKey(requestKey,data.snapshotId)]);accept(data)}).catch(e=>{if(!abort.signal.aborted&&id===listRun.current)setError(e.message)}).finally(()=>{if(!abort.signal.aborted&&id===listRun.current)setLoading(false)});return()=>abort.abort();
 },[requestKey,retry,update,cache]);

 const selected=query?.item||'',snapshot=query?.snapshotId||list?.snapshotId||'',selectedKey=archiveDetailKey(language,snapshot,selected);
 const detailStateKey=itemDetailStateKey(snapshot,selected);

 useEffect(()=>{
  if(!postureReady||detailMode==='dialog'||selected||noAutoSelect.current||!list?.items[0])return;
  update({item:list.items[0].id},true);
 },[postureReady,detailMode,selected,list,update]);

 useEffect(()=>{const cached=cache?.details.get(selectedKey);setResult(cached||null);setDetailError(null);if(cached||!selected||!snapshot)return;const abort=new AbortController(),id=++detailRun.current;
  request<ItemResult>(`/api/items/${encodeURIComponent(selected)}?`+new URLSearchParams({language,snapshotId:snapshot}),{signal:abort.signal}).then(data=>{
   if(abort.signal.aborted||id!==detailRun.current)return;
   if(data?.item?.id!==selected||data.item.language!==language||data.snapshotId!==snapshot){setDetailError({key:selectedKey,message:''});return}
   cache?.details.set(selectedKey,data);setResult(data);
  }).catch(e=>{if(!abort.signal.aborted&&id===detailRun.current)setDetailError({key:selectedKey,message:e.message})});return()=>abort.abort();
 },[selectedKey,selected,snapshot,language,retry,cache]);

 const currentResult=cache?.details.get(selectedKey)||(result&&result.item.id===selected&&result.item.language===language&&result.snapshotId===snapshot?result:null);
 const currentResultRef=useRef(currentResult);currentResultRef.current=currentResult;
 const detailStateKeyRef=useRef(detailStateKey);detailStateKeyRef.current=detailStateKey;
 const prevDetailStateKeyRef=useRef(detailStateKey);

 const currentUiState=getItemDetailUiState(uiStateMapRef.current,detailStateKey);
 const patchDetailUiState=useCallback((patch:Partial<ItemDetailUiState>)=>{
  const key=detailStateKeyRef.current;
  if(!key)return;
  setItemDetailUiState(uiStateMapRef.current,key,patch);
  setUiStateVersion(v=>v+1);
 },[]);

 const onDetailScroll=useCallback((e:UIEvent<HTMLElement>)=>{
  const key=detailStateKeyRef.current;
  if(!key||!currentResultRef.current)return;
  if(activeDetailEl.current&&e.currentTarget!==activeDetailEl.current)return;
  if(typeof window!=='undefined'&&(window.innerWidth!==lastViewportSizeRef.current.w||window.innerHeight!==lastViewportSizeRef.current.h)){
   armViewportResizeGuard();
   return;
  }
  if(resizingViewportRef.current)return;
  const currentTop=e.currentTarget.scrollTop;
  if(restoringScrollRef.current){
   if(expectedRestoredScrollRef.current!==null&&Math.abs(currentTop-expectedRestoredScrollRef.current)<1){
    return;
   }
   restoringScrollRef.current=false;
   expectedRestoredScrollRef.current=null;
  }
  setItemDetailUiState(uiStateMapRef.current,key,{scrollTop:currentTop});
 },[armViewportResizeGuard]);

 useEffect(()=>{
  if(typeof window==='undefined')return;
  lastViewportSizeRef.current={w:window.innerWidth,h:window.innerHeight};
  const onViewportResize=()=>{
   if(window.innerWidth!==lastViewportSizeRef.current.w||window.innerHeight!==lastViewportSizeRef.current.h){
    armViewportResizeGuard();
   }
  };
  window.addEventListener('resize',onViewportResize,{passive:true});
  return()=>{
   window.removeEventListener('resize',onViewportResize);
   cancelResizeGuardRafs();
   resizingViewportRef.current=false;
  };
 },[armViewportResizeGuard,cancelResizeGuardRafs]);

 useLayoutEffect(()=>{if(!loading&&grid.current){grid.current.scrollTop=restoreScroll.current??cache?.scroll.get(requestKey)??0;restoreScroll.current=null}},[loading,requestKey,cache]);

 useLayoutEffect(()=>{
  const saved=getItemDetailUiState(uiStateMapRef.current,detailStateKey).scrollTop;
  const target=resolveMuseumScrollTarget({
   prevStateKey:prevDetailStateKeyRef.current,
   nextStateKey:detailStateKey,
   savedScrollTop:saved,
  });
  if(target.resetStored){
   setItemDetailUiState(uiStateMapRef.current,detailStateKey,{scrollTop:0});
  }
  prevDetailStateKeyRef.current=detailStateKey;
  if(!detailScrollNode)return;
  if(prevMountedDetailNodeRef.current!==detailScrollNode){
   prevMountedDetailNodeRef.current=detailScrollNode;
   cancelResizeGuardRafs();
   resizingViewportRef.current=false;
  }
  const beforeTop=detailScrollNode.scrollTop;
  if(Math.abs(beforeTop-target.scrollTop)<1){
   restoringScrollRef.current=false;
   expectedRestoredScrollRef.current=null;
   return;
  }
  restoringScrollRef.current=true;
  detailScrollNode.scrollTop=target.scrollTop;
  const afterTop=detailScrollNode.scrollTop;
  if(Math.abs(afterTop-beforeTop)<0.5){
   restoringScrollRef.current=false;
   expectedRestoredScrollRef.current=null;
   return;
  }
  expectedRestoredScrollRef.current=afterTop;
  const raf=requestAnimationFrame(()=>{
   restoringScrollRef.current=false;
   expectedRestoredScrollRef.current=null;
  });
  return()=>{
   cancelAnimationFrame(raf);
   restoringScrollRef.current=false;
   expectedRestoredScrollRef.current=null;
  };
 },[detailStateKey,detailMode,currentResult,detailScrollNode,cancelResizeGuardRafs]);

 function filter(patch:Partial<MuseumQuery>){opened.current=false;noAutoSelect.current=false;restoreScroll.current=0;update({...patch,item:'',page:1});grid.current?.scrollTo(0,0)}
 function select(id:string){
  const hadItem=Boolean(stateRef.current?.item);
  lastCard.current=document.activeElement as HTMLElement;
  opened.current=!hadItem&&detailModeRef.current==='dialog';
  update({item:id});
 }
 function close(){
  noAutoSelect.current=true;
  if(detailModeRef.current==='dialog'&&opened.current){
   opened.current=false;
   window.history.back();
  }else{
   opened.current=false;
   update({item:''},true);
  }
 }
 const summary=list?.snapshotId===snapshot?list.items.find(item=>item.id===selected&&item.language===language):undefined;
 const selectedError=detailError?.key===selectedKey?(detailError.message||(zh?'返回的道具资料与当前选择不一致。':'The response did not match the selected item.')):(!snapshot?error:'');
 const detail=selected?<ItemDetail result={currentResult} summary={summary} selected={selected} recordKey={selectedKey} error={selectedError} onRetry={()=>setRetry(v=>v+1)} locale={locale} onClose={close} onSelect={id=>update({item:id},true)} onOpenDocument={onOpenDocument} onAsk={onAsk} uiState={currentUiState} onUiStateChange={patchDetailUiState}/>:<div className="museum-detail-state"><Emblem/><p>{zh?'选择道具，查看它的故事与属性。':'Select an item to read its story and stats.'}</p></div>;
 return <section className="museum-workspace" data-detail-mode={detailMode} aria-label={zh?'万象集录':'Compendium'}>
  <header className="museum-header"><Emblem/><div><h1>{zh?'万象集录':'Compendium'}</h1><p>{zh?'武器、圣遗物与旅途中的珍藏':'Weapons, artifacts and treasures of the journey'}</p></div></header>
  <div className="museum-layout"><div className="museum-inventory">
   <div className="museum-toolbar"><label className="museum-search"><MagnifyingGlass size={21}/><input type="search" aria-label={zh?'搜索道具':'Search items'} placeholder={zh?'搜索道具名称或说明…':'Search item names or descriptions…'} value={search} onChange={e=>setSearch(e.target.value)}/></label><ThemedSelect archive label={zh?'稀有度':'Rarity'} value={query?.rarity||''} onValueChange={rarity=>filter({rarity})} options={[{value:'',label:zh?'全部星级':'All rarities'},...[5,4,3,2,1].map(n=>({value:String(n),label:`${n}${zh?'星':' stars'}`}))]}/><ThemedSelect archive label={zh?'排序':'Sort'} value={query?.sort||'rarity'} onValueChange={sort=>filter({sort:sort as MuseumQuery['sort']})} options={[{value:'rarity',label:zh?'稀有度排序':'By rarity'},{value:'name',label:zh?'名称排序':'By name'}]}/></div>
   <nav className="museum-categories" aria-label={zh?'道具分类':'Item categories'}><button aria-pressed={query?.category===''} onClick={()=>filter({category:'',weaponType:''})}><SquaresFour size={23}/><span>{zh?'全部':'All'}</span></button>{itemCategories.map(category=>{const Icon=categoryIcons[category];return <button key={category} aria-pressed={query?.category===category} onClick={()=>filter({category,weaponType:''})}><Icon size={23} weight="duotone"/><span>{categoryNames[category][zh?0:1]}</span></button>})}</nav>
   <div className="museum-list-options"><span aria-live="polite">{loading?(zh?'检索中…':'Searching…'):list?(zh?`${list.total.toLocaleString(locale)} 条源数据记录`:`${list.total.toLocaleString(locale)} source records`):''}</span>{query?.category==='weapon'&&<ThemedSelect archive label={zh?'武器类型':'Weapon type'} value={query.weaponType} onValueChange={weaponType=>filter({weaponType})} options={[{value:'',label:zh?'全部武器':'All weapons'},...weaponTypes.map((type,i)=>({value:type,label:(zh?['单手剑','双手剑','长柄武器','法器','弓','弩']:['Sword','Claymore','Polearm','Catalyst','Bow','Crossbow'])[i]}))]}/>}<label><input type="checkbox" checked={query?.includeInternal||false} onChange={e=>filter({includeInternal:e.target.checked})}/>{zh?'包含内部记录':'Include internal records'}</label></div>
   <div className="museum-grid-scroll" ref={grid} aria-busy={loading} onScroll={e=>{if(window.location.pathname==='/museum')cache?.scroll.set(requestKey,e.currentTarget.scrollTop)}}>
    {error?<div className="museum-empty"><p role="alert">{zh?'无法读取道具列表：':'Could not load items: '}{error}</p><button onClick={()=>setRetry(v=>v+1)}><ArrowClockwise size={18}/>{zh?'重试':'Retry'}</button></div>:!list&&loading?<div className="museum-grid">{Array.from({length:24},(_,i)=><div className="museum-card-skeleton" key={i}/>)}</div>:list&&!list.ready?<div className="museum-empty"><BookEmpty/><h2>{zh?'此快照尚未构建道具图鉴':'This snapshot has no item catalog'}</h2><p>{zh?'原始文献仍可在尘世文卷阅读。':'Original documents remain available in Teyvat Archive.'}</p></div>:list?.items.length?<div className="museum-grid">{list.items.map(item=><button key={item.id} className="museum-card" data-item-id={item.id} data-category={item.category} data-rarity={item.rarity||1} aria-pressed={selected===item.id} onClick={()=>select(item.id)}><ItemImage item={item} zh={zh}/><Rarity value={item.rarity} zh={zh}/><span className="museum-card-name">{item.name}</span>{selected===item.id&&<span className="museum-selected"><Check size={14} weight="bold"/></span>}{item.state==='internal'&&<small className="museum-internal">{zh?'内部':'Internal'}</small>}</button>)}</div>:<div className="museum-empty"><MagnifyingGlass size={34}/><h2>{zh?'没有找到匹配道具':'No matching items'}</h2><p>{zh?'试试其他名称，或清除当前筛选。':'Try another name or clear the current filters.'}</p><button onClick={()=>{setSearch('');filter({q:'',category:'weapon',rarity:'',weaponType:'',includeInternal:false})}}>{zh?'清除筛选':'Clear filters'}</button></div>}
   </div>
   {list&&list.total>list.pageSize&&<nav className="museum-pagination" aria-label={zh?'分页':'Pagination'}><button aria-label={zh?'上一页':'Previous page'} disabled={loading||list.page<=1} onClick={()=>{opened.current=false;noAutoSelect.current=false;update({page:list.page-1,item:''});grid.current?.scrollTo(0,0)}}><CaretLeft size={19}/></button><span>{list.page} / {Math.ceil(list.total/list.pageSize)}</span><button aria-label={zh?'下一页':'Next page'} disabled={loading||list.page*list.pageSize>=list.total} onClick={()=>{opened.current=false;noAutoSelect.current=false;update({page:list.page+1,item:''});grid.current?.scrollTo(0,0)}}><CaretRight size={19}/></button></nav>}
  </div>{detailMode!=='dialog'&&<aside ref={attachDetailScroll} onScroll={onDetailScroll} className="museum-detail-scroll" aria-label={zh?'道具详情':'Item details'}>{detail}</aside>}</div>
  <Dialog.Root open={detailMode==='dialog'&&!!selected} onOpenChange={open=>{if(!open)close()}}><Dialog.Portal><Dialog.Overlay className="overlay museum-overlay"/><Dialog.Content ref={attachDetailScroll} onScroll={onDetailScroll} className="museum-mobile-detail" onCloseAutoFocus={e=>{e.preventDefault();if(detailModeRef.current==='dialog'&&lastCard.current?.isConnected)lastCard.current.focus({preventScroll:true})}}><Dialog.Title asChild><span className="sr-only">{currentResult?.item.name||summary?.name||(zh?'道具详情':'Item details')}</span></Dialog.Title><Dialog.Description className="sr-only">{zh?'属性、故事和来源':'Stats, story and sources'}</Dialog.Description>{detail}</Dialog.Content></Dialog.Portal></Dialog.Root>
 </section>;
}
function BookEmpty(){return <SquaresFour size={40} weight="duotone"/>}
