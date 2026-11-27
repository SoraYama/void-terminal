import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: '虚空终端 · void-terminal',
    short_name: '虚空终端',
    description: '循着原文，读懂故事与世界。非官方原神知识站。',
    lang: 'zh-CN',
    dir: 'ltr',
    start_url: '/?source=pwa',
    scope: '/',
    display: 'standalone',
    display_override: ['window-controls-overlay', 'standalone', 'minimal-ui'],
    orientation: 'any',
    background_color: '#f7f4ed',
    theme_color: '#243d52',
    categories: ['books', 'education', 'entertainment', 'reference'],
    icons: [
      {
        src: '/icons/icon-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icons/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icons/icon-192-maskable.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'maskable',
      },
      {
        src: '/icons/icon-512-maskable.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
    shortcuts: [
      {
        name: '新对话 · 虚空检索',
        short_name: '检索',
        description: '打开虚空终端主页与原神剧情考据问答',
        url: '/',
        icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }],
      },
      {
        name: '群星图鉴',
        short_name: '角色',
        description: '浏览角色档案、命之座、天赋与语音',
        url: '/characters',
        icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }],
      },
      {
        name: '万象集录',
        short_name: '图鉴',
        description: '查阅武器、圣遗物与道具资料',
        url: '/museum',
        icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }],
      },
      {
        name: '提瓦特舆图',
        short_name: '舆图',
        description: '探索交互式提瓦特资源与区域地图',
        url: '/map',
        icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }],
      },
    ],
  };
}
