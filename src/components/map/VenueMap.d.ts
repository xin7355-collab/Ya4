/**
 * 型別入口：Metro 依平台解析實作
 * - iOS/Android：VenueMap.native.tsx（react-native-maps；iOS 為 Apple Maps，免 key）
 * - Web：VenueMap.web.tsx（清單＋外部地圖連結，不打包 react-native-maps）
 * 日後要換 MapLibre（需 dev build）只要替換這兩個實作。
 */
import type { JSX } from 'react';

import type { VenueMapProps } from './VenueMap.types';

export declare function VenueMap(props: VenueMapProps): JSX.Element;
export type { VenueMapProps };
