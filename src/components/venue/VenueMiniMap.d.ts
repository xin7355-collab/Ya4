/**
 * 型別入口：Metro 依平台解析實作
 * - iOS/Android：VenueMiniMap.native.tsx（react-native-maps；iOS 為 Apple Maps，免 key）
 * - Web：VenueMiniMap.web.tsx（不畫，網頁只有地址＋外部地圖按鈕，APP_SPEC §4.4；不打包 react-native-maps）
 */
import type { JSX } from 'react';

import type { VenueMiniMapProps } from './VenueMiniMap.types';

export declare function VenueMiniMap(props: VenueMiniMapProps): JSX.Element | null;
export type { VenueMiniMapProps };
