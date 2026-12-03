/**
 * 型別入口：Metro 依平台解析實作
 * - iOS/Android：ImportPreviewMap.native.tsx（react-native-maps；iOS 為 Apple Maps，免 key）
 * - Web：ImportPreviewMap.web.tsx（網頁版沒有管理介面，只放說明；不打包 react-native-maps）
 */
import type { JSX } from 'react';

import type { ImportPreviewMapProps } from './ImportPreviewMap.types';

export declare function ImportPreviewMap(props: ImportPreviewMapProps): JSX.Element;
export type { ImportPreviewMapProps };
