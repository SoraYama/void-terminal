'use client';

import {useCallback, useEffect, useRef, useState} from 'react';
import {ArrowRight, BookOpen, FileText} from '@phosphor-icons/react';
import type {DocumentResult, DocumentSummary, Locale} from '../lib/contracts';
import {typeNames} from '../lib/i18n';
import {safeUrl} from '../lib/client';
import {presentSource, readableGameText} from '../lib/source-presentation';
import {ContextWarning} from './context-warning';
import {RecordRelations} from './record-relations';
import {Ornament} from './ui';

export const READER_SELECTION_DEBOUNCE_MS = 100;
export const READER_SELECTION_MAX_CHARS = 6000;

export interface ReaderNodeLike<N = unknown> {
  contains(other: N | null): boolean;
}

export interface ReaderSelectionLike<N = unknown> {
  readonly isCollapsed?: boolean;
  readonly rangeCount?: number;
  readonly anchorNode: N | null;
  readonly focusNode: N | null;
  toString(): string;
  getRangeAt?(index: number): {startContainer: N; endContainer: N};
}

export interface ReaderActiveElementLike {
  closest?(selector: string): unknown;
}

export type ReaderSelectionDecision =
  | {action: 'select'; text: string}
  | {action: 'clear'}
  | {action: 'ignore'};

const PRESERVE_SELECTION_UI_SELECTOR =
  '.selection-bar, [role="dialog"], .sidebar, .mobile-header, [data-duo-posture-switcher], [role="listbox"], .select-menu, .pwa-toast-stack';

function isReaderActiveElementLike(value: unknown): value is ReaderActiveElementLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as {closest?: unknown}).closest === 'function'
  );
}

export function resolveEventTargetElement(target: unknown): ReaderActiveElementLike | null {
  if (isReaderActiveElementLike(target)) {
    return target;
  }
  if (typeof target === 'object' && target !== null && 'parentElement' in target) {
    const parent = (target as {parentElement?: unknown}).parentElement;
    if (isReaderActiveElementLike(parent)) {
      return parent;
    }
  }
  return null;
}

export function isPreservedSelectionUiElement(
  activeElement?: ReaderActiveElementLike | null,
): boolean {
  return Boolean(activeElement?.closest?.(PRESERVE_SELECTION_UI_SELECTOR));
}

export function extractReaderSelection<N = unknown>(
  selection: ReaderSelectionLike<N> | null | undefined,
  container: ReaderNodeLike<N> | null | undefined,
  activeElement?: ReaderActiveElementLike | null,
  preservedInteraction = false,
): ReaderSelectionDecision {
  if (!selection || !container) {
    return {action: 'ignore'};
  }

  const rawText = selection.toString();
  const hasNonEmptyText = !selection.isCollapsed && rawText.trim().length > 0;

  if (hasNonEmptyText) {
    let anchorNode = selection.anchorNode;
    let focusNode = selection.focusNode;
    if ((!anchorNode || !focusNode) && selection.rangeCount && selection.rangeCount > 0 && selection.getRangeAt) {
      try {
        const range = selection.getRangeAt(0);
        anchorNode ??= range.startContainer;
        focusNode ??= range.endContainer;
      } catch {
        return {action: 'ignore'};
      }
    }
    const anchorInside = anchorNode != null && container.contains(anchorNode);
    const focusInside = focusNode != null ? container.contains(focusNode) : anchorInside;
    if (anchorInside && focusInside) {
      return {action: 'select', text: rawText.slice(0, READER_SELECTION_MAX_CHARS)};
    }
    return {action: 'ignore'};
  }

  // Keep `.selection-bar` alive while interacting with Ask, Settings, Sidebar, Posture Switcher, Select portals, or Toasts.
  if (preservedInteraction || isPreservedSelectionUiElement(activeElement)) {
    return {action: 'ignore'};
  }

  if (selection.anchorNode != null) {
    return container.contains(selection.anchorNode)
      ? {action: 'clear'}
      : {action: 'ignore'};
  }

  return {action: 'clear'};
}

export function shouldSkipDeferredSelectionSync<N = unknown>(
  selection: ReaderSelectionLike<N> | null | undefined,
  container: ReaderNodeLike<N> | null | undefined,
  activeElement?: ReaderActiveElementLike | null,
  preservedInteraction = false,
): boolean {
  if (!preservedInteraction && !isPreservedSelectionUiElement(activeElement)) {
    return false;
  }
  return extractReaderSelection(selection, container, activeElement, preservedInteraction).action === 'ignore';
}

export function LibraryCard({item, locale, onOpen}: {
  item: DocumentSummary; locale: Locale; onOpen: () => void;
}) {
  const zh = locale === 'zh-CN';
  const display = presentSource(item, locale);
  return <button className="document-card" data-document-id={item.id} onClick={onOpen}>
    <span className="document-type"><BookOpen size={18}/>{zh ? typeNames[item.type] : item.type}
      {display.unlinked && <span className="record-badge">{zh ? '未归属文本' : 'Unlinked text'}</span>}
    </span>
    <h2>{display.title}</h2>
    {display.note && <span className="derived-title-note">{display.note}</span>}
    <p>{display.excerpt || (zh ? '打开阅读这份记录。' : 'Open this record to read it.')}</p>
    <span className="read-link">{zh ? '阅读全文' : 'Read the passage'}<ArrowRight size={18}/></span>
  </button>;
}

export function LibraryReader({record, locale, onSelection, onOpen}: {
  record: DocumentResult; locale: Locale; onSelection: (text: string) => void;
  onOpen: (id: string, snapshotId?: string) => Promise<void>;
}) {
  const [raw, setRaw] = useState(false);
  const articleRef = useRef<HTMLElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onSelectionRef = useRef(onSelection);
  onSelectionRef.current = onSelection;
  const hasEmittedSelectionRef = useRef(false);
  const preservedInteractionRef = useRef(false);

  const syncSelection = useCallback(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const decision = extractReaderSelection(
      window.getSelection(),
      articleRef.current,
      document.activeElement,
      preservedInteractionRef.current,
    );
    if (decision.action === 'select') {
      preservedInteractionRef.current = false;
      hasEmittedSelectionRef.current = true;
      onSelectionRef.current(decision.text);
    } else if (decision.action === 'clear' && hasEmittedSelectionRef.current) {
      hasEmittedSelectionRef.current = false;
      onSelectionRef.current('');
    }
  }, []);

  const syncSelectionImmediate = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    syncSelection();
  }, [syncSelection]);

  const scheduleSync = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (
      typeof window !== 'undefined' &&
      typeof document !== 'undefined' &&
      shouldSkipDeferredSelectionSync(
        window.getSelection(),
        articleRef.current,
        document.activeElement,
        preservedInteractionRef.current,
      )
    ) {
      return;
    }
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      syncSelection();
    }, READER_SELECTION_DEBOUNCE_MS);
  }, [syncSelection]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const trackPreservedInteraction = (event: Event) => {
      preservedInteractionRef.current = isPreservedSelectionUiElement(
        resolveEventTargetElement(event.target),
      );
    };
    document.addEventListener('selectionchange', scheduleSync);
    document.addEventListener('pointerdown', trackPreservedInteraction, true);
    document.addEventListener('touchstart', trackPreservedInteraction, true);
    document.addEventListener('keydown', trackPreservedInteraction, true);
    return () => {
      document.removeEventListener('selectionchange', scheduleSync);
      document.removeEventListener('pointerdown', trackPreservedInteraction, true);
      document.removeEventListener('touchstart', trackPreservedInteraction, true);
      document.removeEventListener('keydown', trackPreservedInteraction, true);
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [scheduleSync]);

  const zh = locale === 'zh-CN';
  const doc = record.document;
  const display = presentSource(doc, locale);
  const paragraphs = readableGameText(doc.text, locale).split('\n').filter(p => p.trim());
  return <>
    <div className="reading-heading">
      <span className="eyebrow">{zh ? typeNames[doc.type] : doc.type} · {doc.language === 'zh-CN' ? (zh ? '中文原文' : 'Chinese source') : (zh ? '英文原文' : 'English source')}</span>
      <h1>{display.title}</h1>
      {display.note && <p className="derived-title-note">{display.note}</p>}
    </div>
    <Ornament/>
    <ContextWarning metadata={doc.metadata} locale={locale}/>
    <div className="reading-view-switch" role="group" aria-label={zh ? '文本显示方式' : 'Text display'}>
      <button aria-pressed={!raw} onClick={() => setRaw(false)}>{zh ? '阅读排版' : 'Reading view'}</button>
      <button aria-pressed={raw} onClick={() => setRaw(true)}>{zh ? '原始文本' : 'Raw text'}</button>
    </div>
    <article
      ref={articleRef}
      className={'reading-text' + (raw ? ' raw-text' : '')}
      onMouseUp={syncSelectionImmediate}
      onKeyUp={syncSelectionImmediate}
      onTouchEnd={scheduleSync}
      onPointerUp={e => {
        if (e.pointerType === 'pen') syncSelectionImmediate();
        else if (e.pointerType === 'touch') scheduleSync();
      }}
    >
      {raw ? doc.text : paragraphs.map((p, i) => <p key={i}>{p}</p>)}
    </article>
    <RecordRelations document={record} zh={zh} openDocument={onOpen}/>
    <details className="record-provenance">
      <summary><FileText size={16}/>{zh ? '出处与原始记录' : 'Source and original record'}</summary>
      <dl className="metadata">
        <dt>{zh ? '原始标题' : 'Original title'}</dt><dd>{doc.title}</dd>
        <dt>{zh ? '文件' : 'File'}</dt><dd>{doc.source.path}</dd>
        <dt>{zh ? '定位' : 'Location'}</dt><dd>{doc.source.locator}</dd>
        <dt>{zh ? '资料快照' : 'Snapshot'}</dt><dd>{record.snapshotId}</dd>
      </dl>
      {safeUrl(doc.source.url) && <a target="_blank" rel="noopener noreferrer" href={safeUrl(doc.source.url)}>{zh ? '查看上游原文' : 'View upstream source'} ↗</a>}
    </details>
  </>;
}
