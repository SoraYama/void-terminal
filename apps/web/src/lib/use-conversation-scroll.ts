import {useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react';

export interface ReadingAnchorCandidate {
 index:number;
 top:number;
 bottom:number;
 height:number;
}

export interface ReadingAnchor {
 index:number;
 topOffset:number;
 progressRatio:number;
}

export function selectReadingAnchor(
 candidates:readonly ReadingAnchorCandidate[],
 thresholdTop=8,
):ReadingAnchor|null{
 const safeThreshold=Number.isFinite(thresholdTop)?thresholdTop:8;
 const picked=candidates.find(
  candidate=>
   Number.isFinite(candidate.top)
   &&Number.isFinite(candidate.bottom)
   &&Number.isFinite(candidate.height)
   &&candidate.height>0
   &&candidate.bottom>safeThreshold,
 );
 if(!picked)return null;
 if(picked.top<0){
  const progressRatio=Math.min(1,Math.max(0,-picked.top/Math.max(1,picked.height)));
  return {index:picked.index,topOffset:0,progressRatio};
 }
 return {index:picked.index,topOffset:picked.top,progressRatio:0};
}

export function computeAnchorScrollDelta(input:{
 currentTop:number;
 currentHeight:number;
 savedTopOffset:number;
 savedProgressRatio:number;
}):number{
 const safeCurrentTop=Number.isFinite(input.currentTop)?input.currentTop:0;
 const safeCurrentHeight=Number.isFinite(input.currentHeight)&&input.currentHeight>0?input.currentHeight:1;
 const safeSavedTopOffset=Number.isFinite(input.savedTopOffset)?input.savedTopOffset:0;
 const safeSavedProgressRatio=Number.isFinite(input.savedProgressRatio)?Math.min(1,Math.max(0,input.savedProgressRatio)):0;
 const targetTop=safeSavedProgressRatio>0
  ?-(safeSavedProgressRatio*Math.max(1,safeCurrentHeight))
  :safeSavedTopOffset;
 const delta=safeCurrentTop-targetTop;
 return Number.isFinite(delta)?delta:0;
}

export function computeRestoredScrollTop(input:{
 currentScrollTop:number;
 scrollHeight:number;
 clientHeight:number;
 currentTop:number;
 currentHeight:number;
 savedTopOffset:number;
 savedProgressRatio:number;
}):number{
 const safeScrollHeight=Number.isFinite(input.scrollHeight)?Math.max(0,input.scrollHeight):0;
 const safeClientHeight=Number.isFinite(input.clientHeight)?Math.max(0,input.clientHeight):0;
 const maxScroll=Math.max(0,safeScrollHeight-safeClientHeight);
 const safeCurrentScrollTop=Number.isFinite(input.currentScrollTop)?Math.max(0,input.currentScrollTop):0;
 const nextTop=safeCurrentScrollTop+computeAnchorScrollDelta(input);
 if(!Number.isFinite(nextTop))return Math.min(maxScroll,safeCurrentScrollTop);
 return Math.min(maxScroll,Math.max(0,nextTop));
}

export function shouldRestoreReadingAnchor(input:{
 autoScroll:boolean;
 prevWidth:number;
 nextWidth:number;
 hasAnchor:boolean;
}):boolean{
 return !input.autoScroll
  &&input.hasAnchor
  &&input.prevWidth>0
  &&input.nextWidth>0
  &&Math.abs(input.nextWidth-input.prevWidth)>=2;
}

const READING_ANCHOR_SELECTOR='.conversation-messages .markdown > *, .conversation-messages .message.user > .message-body > p';

/** Follow the answer, not footnotes. Scroll input always wins over generation. */
export function useConversationScroll(revision:unknown,stage:string,active:boolean,conversationId?:string){
 const chatScroll=useRef<HTMLDivElement>(null),answerTail=useRef<HTMLDivElement>(null),autoScroll=useRef(true);
 const lastScrollTop=useRef(0);
 const readingAnchor=useRef<{element:Element;topOffset:number;progressRatio:number}|null>(null);
 const lastViewportWidth=useRef(0);
 const programmaticScroll=useRef(false);
 const programmaticRaf=useRef<number|null>(null);
 const [awayFromBottom,setAwayFromBottom]=useState(false),[compact,setCompact]=useState(false);
 const captureAnchor=useCallback(()=>{
  const viewport=chatScroll.current;
  if(!viewport||viewport.scrollTop<=2){readingAnchor.current=null;return}
  const nodes=Array.from(viewport.querySelectorAll(READING_ANCHOR_SELECTOR));
  if(!nodes.length){readingAnchor.current=null;return}
  const vpRect=viewport.getBoundingClientRect();
  const candidates:ReadingAnchorCandidate[]=nodes.map((node,index)=>{
   const rect=node.getBoundingClientRect();
   return {index,top:rect.top-vpRect.top,bottom:rect.bottom-vpRect.top,height:rect.height};
  });
  const picked=selectReadingAnchor(candidates);
  readingAnchor.current=picked?{element:nodes[picked.index],topOffset:picked.topOffset,progressRatio:picked.progressRatio}:null;
 },[]);
 const updateCompact=useCallback(()=>{
  const viewport=chatScroll.current;if(!viewport)return;
  const cover=viewport.querySelector('.conversation-cover');
  const header=viewport.parentElement?.querySelector('.conversation-header');
  setCompact(Boolean(cover&&header&&cover.getBoundingClientRect().bottom<=viewport.getBoundingClientRect().top+header.clientHeight));
 },[]);
 const updatePosition=useCallback(()=>{
  updateCompact();
  const viewport=chatScroll.current,tail=answerTail.current;
  if(!viewport||!tail){setAwayFromBottom(false);return}
  // Pausing follow is independent of whether there is an answer below to jump to.
  const remaining=viewport.scrollHeight-viewport.clientHeight-viewport.scrollTop;
  setAwayFromBottom(remaining>2&&tail.getBoundingClientRect().bottom>viewport.getBoundingClientRect().bottom+2);
 },[updateCompact]);
 const followAnswer=useCallback((reposition=false)=>{
  const viewport=chatScroll.current,tail=answerTail.current;if(!viewport||!tail)return;
  const distance=tail.getBoundingClientRect().bottom-viewport.getBoundingClientRect().bottom+36;
  if(distance>0||reposition)viewport.scrollTop+=distance;
  lastScrollTop.current=viewport.scrollTop;
  updatePosition();
 },[updatePosition]);
 const pauseFollow=useCallback(()=>{autoScroll.current=false;captureAnchor();updatePosition()},[captureAnchor,updatePosition]);
 const resumeFollow=useCallback(()=>{readingAnchor.current=null;autoScroll.current=true;followAnswer(true)},[followAnswer]);
 const onScroll=useCallback(()=>{
  const viewport=chatScroll.current,tail=answerTail.current;if(!viewport||!tail)return;
  if(programmaticScroll.current){
   programmaticScroll.current=false;
   lastScrollTop.current=viewport.scrollTop;
   updatePosition();
   return;
  }
  updatePosition();
  const distance=tail.getBoundingClientRect().bottom-viewport.getBoundingClientRect().bottom;
  const nearAnswer=Math.abs(distance)<90;
  const movingUp=viewport.scrollTop<lastScrollTop.current-1;
  const movingDown=viewport.scrollTop>lastScrollTop.current+1;
  if(movingUp||!nearAnswer)autoScroll.current=false;
  else if(movingDown)autoScroll.current=true;
  if(!autoScroll.current)captureAnchor();
  else readingAnchor.current=null;
  lastScrollTop.current=viewport.scrollTop;
 },[captureAnchor,updatePosition]);
 useLayoutEffect(()=>{if(active){if(autoScroll.current)followAnswer();else updatePosition()}},[revision,stage,active,followAnswer,updatePosition]);
 useEffect(()=>{
  if(!active)return;
  const viewport=chatScroll.current;if(!viewport)return;
  lastViewportWidth.current=Math.round(viewport.getBoundingClientRect().width);
  const observer=new ResizeObserver(()=>{
   const nextWidth=Math.round(viewport.getBoundingClientRect().width);
   const anchor=readingAnchor.current;
   const restore=shouldRestoreReadingAnchor({
    autoScroll:autoScroll.current,
    prevWidth:lastViewportWidth.current,
    nextWidth,
    hasAnchor:Boolean(anchor?.element.isConnected),
   });
   lastViewportWidth.current=nextWidth;
   if(autoScroll.current){
    followAnswer();
   }else if(restore&&anchor&&anchor.element.isConnected){
    const vpRect=viewport.getBoundingClientRect();
    const elRect=anchor.element.getBoundingClientRect();
    const nextTop=computeRestoredScrollTop({
     currentScrollTop:viewport.scrollTop,
     scrollHeight:viewport.scrollHeight,
     clientHeight:viewport.clientHeight,
     currentTop:elRect.top-vpRect.top,
     currentHeight:elRect.height,
     savedTopOffset:anchor.topOffset,
     savedProgressRatio:anchor.progressRatio,
    });
    const browserClamped=Math.abs(viewport.scrollTop-lastScrollTop.current)>=0.5;
    if(Math.abs(nextTop-viewport.scrollTop)>=0.5){
     programmaticScroll.current=true;
     viewport.scrollTop=nextTop;
     lastScrollTop.current=viewport.scrollTop;
     if(programmaticRaf.current!==null)cancelAnimationFrame(programmaticRaf.current);
     programmaticRaf.current=requestAnimationFrame(()=>{
      programmaticRaf.current=null;
      programmaticScroll.current=false;
     });
    }else if(browserClamped){
     programmaticScroll.current=true;
     lastScrollTop.current=viewport.scrollTop;
     if(programmaticRaf.current!==null)cancelAnimationFrame(programmaticRaf.current);
     programmaticRaf.current=requestAnimationFrame(()=>{
      programmaticRaf.current=null;
      programmaticScroll.current=false;
     });
    }
    updatePosition();
   }else{
    updatePosition();
   }
  });
  observer.observe(viewport);
  const messages=viewport.querySelector('.conversation-messages');if(messages)observer.observe(messages);
  return()=>{
   observer.disconnect();
   if(programmaticRaf.current!==null){
    cancelAnimationFrame(programmaticRaf.current);
    programmaticRaf.current=null;
   }
   programmaticScroll.current=false;
  };
 },[active,followAnswer,updatePosition]);
 useLayoutEffect(()=>{autoScroll.current=true;lastScrollTop.current=0;readingAnchor.current=null;programmaticScroll.current=false;setAwayFromBottom(false);if(active)followAnswer(true)},[conversationId,active,followAnswer]);
 return {chatScroll,answerTail,autoScroll,awayFromBottom,compact,onScroll,pauseFollow,resumeFollow};
}
