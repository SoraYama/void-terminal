import type {Locale} from './contracts';
import type {PosturePreference,PostureSource,ResolvedPosture} from './device-posture';

const zhCN={
 newChat:'新对话',library:'尘世文卷',recent:'最近对话',settings:'设置',tagline:'循着原文，读懂故事与世界',title:'从一个问题，\n走进提瓦特',ask:'向虚空提问…',follow:'继续追问…',all:'全部资料',deep:'深入考据',character:'角色故事',quest:'任务脉络',book:'书籍考据',unofficial:'非官方原神知识站',sources:'来源原文',send:'发送',stop:'停止生成',loading:'正在读取…',empty:'这里还没有记录',search:'搜索书籍、任务或关键词…',status:'数据状态',close:'关闭',copy:'复制',export:'导出',delete:'删除',regenerate:'重新生成',edit:'编辑并分支',sourceLang:'资料语言',sourceLangHelp:'资料语言仅用于对话考据检索。图鉴和尘世文卷的浏览内容跟随界面语言；引用保留原文。',theme:'外观',light:'浅色',dark:'深色',system:'跟随系统',uiLang:'界面语言',test:'测试连接',connectionSuccess:'连接成功，当前模型可用；本次未请求生成内容。',connectionMissingKey:'请输入 API Key 后开始提问。',connectionKeyRejected:'密钥未被接受，请检查密钥后重试。',connectionUnavailable:'模型服务暂不可用，或此密钥无权访问当前模型，请稍后重试。',connectionFailed:'连接测试失败，请检查网络后重试。',clear:'清除本地记录',noData:'暂无匹配的原文',retry:'重试',reading:'原文阅读',askSelection:'询问这段原文',selected:'当前选中段落',readOriginal:'阅读完整原文',notice:'回答以检索到的原文为依据；综合推论仍需核对。',local:'对话历史保存在此设备',keyNote:'密钥仅保存在当前页面内存；请求时经本站后端转发给模型服务，刷新后清除。',mode:'模型连接',key:'模型 API Key',available:'可用',unavailable:'尚未就绪',previous:'上一页',next:'下一页',context:'上下文',clearKey:'清除密钥',storageError:'无法保存本地记录，请检查浏览器存储权限。',
 pwaInstallTitle:'安装虚空终端',
 pwaInstallBody:'添加到主屏幕后可全屏运行，支持离线查看界面与本地对话历史。',
 pwaInstallCta:'安装应用',
 pwaInstallDismiss:'暂不安装',
 pwaInstalled:'已作为应用运行',
 pwaInstallUnavailable:'当前浏览器暂不支持一键安装',
 pwaIosGuideTitle:'在 iPhone / iPhone Duo 上安装',
 pwaIosGuideCta:'查看安装步骤',
 pwaIosGuideStep1:'1. 在 Safari 中轻点“共享”按钮（iPhone Duo 外屏位于侧边控制栏，展开内屏位于顶部栏）。',
 pwaIosGuideStep2:'2. 选择“添加到主屏幕”，确认开启“作为网页 App 打开”后轻点“添加”。',
 pwaIosGuideNote:'添加到主屏幕后将以独立全屏窗口打开，并自动适配 iPhone Duo 折叠形态。',
 pwaReopenGuide:'查看主屏幕安装指引',
 pwaUpdateTitle:'虚空终端已有新版本',
 pwaUpdateBody:'刷新后即可启用最新的界面与离线缓存。',
 pwaUpdateNow:'立即更新',
 pwaUpdateLater:'稍后',
 pwaUpdateDeferredBusy:'当前正在生成回答，请等待完成后再更新，以免中断本次考据。',
 pwaUpdateWarnDraft:'输入框或编辑框中仍有未发送内容，更新刷新后将清空当前草稿。',
 pwaUpdateWarnApiKey:'当前页面内存中的模型 API Key 将在刷新后清除，更新后需重新输入。',
 pwaUpdateChecking:'正在检查更新…',
 pwaUpdateUpToDate:'当前已是最新版本',
 pwaUpdateReadyStatus:'检测到新版本，可立即更新',
 pwaUpdateCheckFailed:'暂时无法检查更新，请稍后重试。',
 pwaOfflineBannerTitle:'当前离线',
 pwaOfflineBannerBody:'离线模式 · 本地对话历史与已缓存记录仍可阅读，暂无法发起在线提问。',
 pwaOfflineSendGuard:'当前处于离线状态，无法发起在线考据提问；你的草稿已保留，恢复网络后可立即发送。',
 pwaReconnected:'网络已恢复连接，正在同步最新状态。',
 pwaSettingsTitle:'应用安装与离线',
 pwaSettingsDesc:'管理主屏幕安装、版本更新与静态离线缓存。',
 pwaStatusLabel:'运行模式',
 pwaStatusStandalone:'独立应用',
 pwaStatusBrowser:'浏览器标签页',
 pwaSwStatusLabel:'离线服务',
 pwaSwReady:'已就绪',
 pwaSwInactive:'未启用',
 pwaCheckUpdate:'检查更新',
 pwaClearCache:'清除离线缓存',
 pwaClearCacheNote:'仅清除应用界面与静态资源缓存，不会删除保存在此设备的对话历史。',
 pwaClearingCache:'正在清除缓存…',
 pwaCacheClearedEmpty:'当前没有可清除的离线缓存，本地对话历史已保留。',
 pwaCacheClearError:'清除离线缓存失败，请检查浏览器存储权限后重试。',
 postureSectionTitle:'屏幕形态与布局',
 postureSectionDesc:'根据视口尺寸与折叠形态自适应布局；在 Safari 中也可手动开启双卷或书案悬停模式。',
 postureLabel:'界面形态',
 postureAuto:'自动适配',
 postureAutoDesc:'按视口与折叠传感器自动切换',
 postureCompact:'掌中单手',
 postureCompactDesc:'单手紧凑布局，适合外屏与分屏',
 postureInnerPortrait:'竖卷舒展',
 postureInnerPortraitDesc:'收起侧栏，专注长文舒展阅读',
 postureBook:'展开双卷',
 postureBookDesc:'左右双栏避开中折线，支持左问右查',
 postureTabletop:'书案悬停',
 postureTabletopDesc:'上屏阅读展示，下屏输入与控制',
 postureResolvedCompactPortrait:'外屏单手',
 postureResolvedCompactLandscape:'外屏横置',
 postureResolvedInnerPortrait:'竖卷舒展',
 postureResolvedInnerLandscape:'展开双栏',
 postureResolvedBookFolded:'展开双卷',
 postureResolvedTabletopFolded:'书案悬停',
 postureResolvedDesktop:'桌面宽屏',
 postureSourceNative:'折叠传感器检测',
 postureSourceHeuristic:'视口几何适配',
 postureSourceManual:'手动指定',
 sourcePaneRegion:'来源原文对照面板',
 sourcePaneClose:'关闭来源对照面板',
 sourcePaneDock:'右侧并排对照',
 sourcePaneOverlay:'浮层抽屉查看',
 mapFiltersToggleExpand:'展开区域与资源筛选',
 mapFiltersToggleCollapse:'收起区域与资源筛选',
 mapFiltersSummaryLabel:'当前探索范围',
} as const satisfies Record<string,string>;

export type Copy={readonly [K in keyof typeof zhCN]:string};

const en:Copy={
 newChat:'New conversation',library:'Teyvat Archive',recent:'Recent conversations',settings:'Settings',tagline:'Follow the sources. Discover the stories.',title:'One question.\nA world of stories.',ask:'Ask the Akasha…',follow:'Ask a follow-up…',all:'All sources',deep:'Deep research',character:'Character stories',quest:'Quest threads',book:'Books & lore',unofficial:'Unofficial Genshin knowledge archive',sources:'Original sources',send:'Send',stop:'Stop generation',loading:'Reading…',empty:'No conversations yet',search:'Search books, quests, or keywords…',status:'Corpus status',close:'Close',copy:'Copy',export:'Export',delete:'Delete',regenerate:'Regenerate',edit:'Edit & branch',sourceLang:'Source language',sourceLangHelp:'Source language is used for chat research. Archive browsing follows the interface language; citations retain their original text.',theme:'Appearance',light:'Light',dark:'Dark',system:'System',uiLang:'Interface language',test:'Test connection',connectionSuccess:'Connected. The configured model is available; no generation was requested.',connectionMissingKey:'Enter an API key to start.',connectionKeyRejected:'The model API key was not accepted. Check your key and try again.',connectionUnavailable:'The model service is unavailable or this key cannot access the configured model. Try again later.',connectionFailed:'Connection test failed. Check your network and try again.',clear:'Clear local history',noData:'No matching sources',retry:'Retry',reading:'Original text',askSelection:'Ask about selected text',selected:'Selected passage',readOriginal:'Read full document',notice:'Answers use retrieved sources; verify any interpretation against the original.',local:'Conversation history is stored on this device',keyNote:'Your key stays in page memory and clears on refresh. Requests pass it through this server to the model provider.',mode:'Model connection',key:'Model API key',available:'Ready',unavailable:'Not ready',previous:'Previous',next:'Next',context:'Context',clearKey:'Clear key',storageError:'Could not save history. Check browser storage permissions.',
 pwaInstallTitle:'Install void-terminal',
 pwaInstallBody:'Add to your Home Screen for full-screen reading, quick launch, and offline access to local history.',
 pwaInstallCta:'Install app',
 pwaInstallDismiss:'Not now',
 pwaInstalled:'Installed as app',
 pwaInstallUnavailable:'Direct install is unavailable in this browser',
 pwaIosGuideTitle:'Install on iPhone & iPhone Duo',
 pwaIosGuideCta:'Install guide',
 pwaIosGuideStep1:'1. In Safari, tap the Share button (in the outer display side column on iPhone Duo, or the top bar when unfolded).',
 pwaIosGuideStep2:'2. Choose “Add to Home Screen”, make sure “Open as Web App” is enabled, and tap Add.',
 pwaIosGuideNote:'Launches as a standalone full-screen web app with adaptive iPhone Duo posture layouts.',
 pwaReopenGuide:'View Home Screen install guide',
 pwaUpdateTitle:'A new version is ready',
 pwaUpdateBody:'Reload to apply the latest interface and offline cache.',
 pwaUpdateNow:'Update now',
 pwaUpdateLater:'Later',
 pwaUpdateDeferredBusy:'An answer is streaming. Wait for it to finish before updating so your research is not interrupted.',
 pwaUpdateWarnDraft:'You have an unsent draft or active edit. Reloading to update will discard it.',
 pwaUpdateWarnApiKey:'Your in-memory model API key clears on reload and will need to be re-entered after updating.',
 pwaUpdateChecking:'Checking for updates…',
 pwaUpdateUpToDate:'You are up to date',
 pwaUpdateReadyStatus:'Update ready to apply',
 pwaUpdateCheckFailed:'Could not check for updates. Try again later.',
 pwaOfflineBannerTitle:'Offline',
 pwaOfflineBannerBody:'Offline mode · Local conversation history and cached records remain readable; live research is paused.',
 pwaOfflineSendGuard:'You are offline. Live research is unavailable, but your draft is preserved for when you reconnect.',
 pwaReconnected:'Connection restored. Syncing latest status.',
 pwaSettingsTitle:'App & offline',
 pwaSettingsDesc:'Manage Home Screen installation, app updates, and static offline caches.',
 pwaStatusLabel:'App mode',
 pwaStatusStandalone:'Standalone app',
 pwaStatusBrowser:'Browser tab',
 pwaSwStatusLabel:'Offline service',
 pwaSwReady:'Active',
 pwaSwInactive:'Inactive',
 pwaCheckUpdate:'Check for updates',
 pwaClearCache:'Clear offline cache',
 pwaClearCacheNote:'Clears cached app shell and static assets only. Conversation history stored on this device is preserved.',
 pwaClearingCache:'Clearing cache…',
 pwaCacheClearedEmpty:'No offline caches to clear. Local conversation history is preserved.',
 pwaCacheClearError:'Could not clear offline cache. Check browser storage permissions and try again.',
 postureSectionTitle:'Screen posture & layout',
 postureSectionDesc:'Adapts layout to viewport geometry and fold posture. You can also choose Book Spread or Tabletop Flex manually in Safari.',
 postureLabel:'Layout posture',
 postureAuto:'Auto',
 postureAutoDesc:'Follows viewport geometry and fold sensors',
 postureCompact:'Compact',
 postureCompactDesc:'One-handed compact layout for cover & Split View',
 postureInnerPortrait:'Inner Portrait',
 postureInnerPortraitDesc:'Collapsed rail with spacious vertical reading',
 postureBook:'Book Spread',
 postureBookDesc:'Two-page spread with crease clearance & side-by-side sources',
 postureTabletop:'Tabletop Flex',
 postureTabletopDesc:'Upper viewing stage with lower ergonomic control deck',
 postureResolvedCompactPortrait:'Compact portrait',
 postureResolvedCompactLandscape:'Compact landscape',
 postureResolvedInnerPortrait:'Inner portrait',
 postureResolvedInnerLandscape:'Inner landscape',
 postureResolvedBookFolded:'Book spread',
 postureResolvedTabletopFolded:'Tabletop flex',
 postureResolvedDesktop:'Desktop',
 postureSourceNative:'Fold sensor',
 postureSourceHeuristic:'Viewport geometry',
 postureSourceManual:'Manual override',
 sourcePaneRegion:'Docked source reference pane',
 sourcePaneClose:'Close source reference pane',
 sourcePaneDock:'Dock beside chat',
 sourcePaneOverlay:'View as overlay drawer',
 mapFiltersToggleExpand:'Show region & resource filters',
 mapFiltersToggleCollapse:'Hide region & resource filters',
 mapFiltersSummaryLabel:'Active map filters',
};

export const labels:Record<Locale,Copy>={'zh-CN':zhCN,en};
export const text=(locale:Locale):Copy=>labels[locale];

export const typeNames:Record<string,string>={quest:'任务',dialogue:'对话',book:'书籍',weapon:'武器',artifact:'圣遗物',material:'材料',furniture:'摆设',character:'角色',voice:'语音',enemy:'敌人',food:'食物',achievement:'成就',tcg:'七圣召唤',other:'其他'};

export function pwaCacheClearedMessage(count:number,locale:Locale):string{
 const n=Number.isFinite(count)?Math.floor(count):0;
 if(n<=0)return labels[locale].pwaCacheClearedEmpty;
 if(locale==='zh-CN')return `已清除 ${n} 组离线缓存，本地对话历史已保留。`;
 return `Cleared ${n} offline ${n===1?'cache':'caches'}. Local conversation history is preserved.`;
}

export function posturePreferenceLabel(mode:PosturePreference,locale:Locale):string{
 const copy=labels[locale];
 switch(mode){
  case 'auto':return copy.postureAuto;
  case 'compact':return copy.postureCompact;
  case 'inner-portrait':return copy.postureInnerPortrait;
  case 'book':return copy.postureBook;
  case 'tabletop':return copy.postureTabletop;
 }
}

export function posturePreferenceDescription(mode:PosturePreference,locale:Locale):string{
 const copy=labels[locale];
 switch(mode){
  case 'auto':return copy.postureAutoDesc;
  case 'compact':return copy.postureCompactDesc;
  case 'inner-portrait':return copy.postureInnerPortraitDesc;
  case 'book':return copy.postureBookDesc;
  case 'tabletop':return copy.postureTabletopDesc;
 }
}

export function postureSourceLabel(source:PostureSource,locale:Locale):string{
 const copy=labels[locale];
 switch(source){
  case 'native':return copy.postureSourceNative;
  case 'heuristic':return copy.postureSourceHeuristic;
  case 'manual':return copy.postureSourceManual;
 }
}

export function resolvedPostureLabel(posture:ResolvedPosture,locale:Locale):string{
 const copy=labels[locale];
 switch(posture){
  case 'compact-portrait':return copy.postureResolvedCompactPortrait;
  case 'compact-landscape':return copy.postureResolvedCompactLandscape;
  case 'inner-portrait':return copy.postureResolvedInnerPortrait;
  case 'inner-landscape':return copy.postureResolvedInnerLandscape;
  case 'book-folded':return copy.postureResolvedBookFolded;
  case 'tabletop-folded':return copy.postureResolvedTabletopFolded;
  case 'desktop':return copy.postureResolvedDesktop;
 }
}

export function contextWarning(metadata:Record<string,unknown>|undefined,locale:Locale):string|null{
 if(metadata?.contextUnknown!==true)return null;
 return locale==='zh-CN'?'尚未关联到角色或任务；请勿据此推断说话人、剧情顺序或正式开放状态。':'Not yet linked to a character or quest. Do not infer speakers, story order, or official release status from this text.';
}

export function branchContextNote(metadata:Record<string,unknown>|undefined,locale:Locale){
 const candidate=metadata?.contextRelation??metadata?.relation;
 const relation=candidate&&typeof candidate==='object'&&!Array.isArray(candidate)?candidate as Record<string,unknown>:null;
 if(!relation&&metadata?.conditionUnknown!==true)return null;
 let condition:string|null=null;
 const raw=relation?.condition;
 if(typeof raw==='string'&&raw.trim())condition=raw;
 else if(raw!==undefined&&raw!==null&&typeof raw!=='string'){try{condition=JSON.stringify(raw)??null}catch{condition=null}}
 const unknown=metadata?.conditionUnknown===true||relation?.conditionUnknown===true||!condition;
 return {label:locale==='zh-CN'?'分支关联':'Related branch',kind:typeof relation?.kind==='string'?relation.kind:null,targetId:typeof relation?.targetId==='string'?relation.targetId:null,condition,conditionLabel:locale==='zh-CN'?'条件原文':'Original condition',unknownLabel:unknown?(locale==='zh-CN'?'条件未确认':'Condition unknown'):null};
}

