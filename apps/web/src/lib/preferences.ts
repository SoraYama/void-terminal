import type {Locale,ModelProvider} from './contracts';
import type {DeploymentMode} from './deployment';
import type {PosturePreference} from './device-posture';

export const DEFAULT_POSTURE_MODE:PosturePreference='auto';

export interface Preferences {
 theme:'light'|'dark'|'system';
 locale:Locale;
 sourceLanguage:Locale;
 mode:'byok'|'shared';
 modelBaseUrl?:string;
 modelName?:string;
 sidebarCollapsed?:boolean;
 postureMode?:PosturePreference;
 pwaInstallDismissedAt?:number|null;
}

export const defaults:Preferences={theme:'light',locale:'zh-CN',sourceLanguage:'zh-CN',mode:'byok'};

export function isPosturePreference(value:unknown):value is PosturePreference{
 return value==='auto'||value==='compact'||value==='inner-portrait'||value==='book'||value==='tabletop';
}

export function sanitizePosturePreference(value:unknown):PosturePreference{
 return isPosturePreference(value)?value:DEFAULT_POSTURE_MODE;
}

export function sanitizeDismissedAt(value:unknown):number|null{
 if(typeof value!=='number'||!Number.isFinite(value)||value<=0)return null;
 return value;
}

export function effectivePostureMode(p:Pick<Preferences,'postureMode'>|null|undefined):PosturePreference{
 return sanitizePosturePreference(p?.postureMode);
}

export function effectivePwaInstallDismissedAt(p:Pick<Preferences,'pwaInstallDismissedAt'>|null|undefined):number|null{
 return sanitizeDismissedAt(p?.pwaInstallDismissedAt);
}

// Deployment policy always wins over a preference saved by an older release.
// Keep provider settings so returning to a self-hosted deployment loses no data.
export function preferencesForDeployment(p:Preferences,mode:DeploymentMode):Preferences{return {...p,mode:mode==='hosted'?'shared':'byok'}}

export function safePreferences(value:unknown):Preferences {
 const v=(value&&typeof value==='object'&&!Array.isArray(value)?value:{}) as Record<string,unknown>;
 const result:Preferences={theme:v.theme==='dark'||v.theme==='system'?v.theme:'light',locale:v.locale==='en'?'en':'zh-CN',sourceLanguage:v.sourceLanguage==='en'?'en':'zh-CN',mode:v.mode==='shared'?'shared':'byok'};
 if(typeof v.modelBaseUrl==='string'&&v.modelBaseUrl.length<=2048){try{const u=new URL(v.modelBaseUrl.trim());if(u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash)result.modelBaseUrl=v.modelBaseUrl.trim().replace(/\/+$/,'')}catch{}}
 if(typeof v.modelName==='string'&&v.modelName.trim()&&v.modelName.length<=200&&!/[\s\x00-\x1f\x7f]/.test(v.modelName.trim()))result.modelName=v.modelName.trim();
 if(typeof v.sidebarCollapsed==='boolean')result.sidebarCollapsed=v.sidebarCollapsed;
 if(isPosturePreference(v.postureMode))result.postureMode=v.postureMode;
 const dismissedAt=sanitizeDismissedAt(v.pwaInstallDismissedAt);
 if(dismissedAt!==null)result.pwaInstallDismissedAt=dismissedAt;
 return result;
}

export function selectedProvider(p:Preferences):ModelProvider|undefined{
 if(p.mode!=='byok')return undefined;
 const baseUrl=p.modelBaseUrl?.trim(),model=p.modelName?.trim();
 return baseUrl||model?{...(baseUrl?{baseUrl}:{}),...(model?{model}:{})}:undefined;
}

export function readPreferences(){try{return safePreferences(JSON.parse(localStorage.getItem('void.preferences')||'{}'))}catch{return {...defaults}}}
export function writePreferences(p:Preferences){localStorage.setItem('void.preferences',JSON.stringify(safePreferences(p)))}

