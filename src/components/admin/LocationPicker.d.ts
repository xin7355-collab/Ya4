/**
 * 型別入口：Metro 依平台解析實作
 * - iOS/Android：LocationPicker.native.tsx（react-native-maps；iOS 為 Apple Maps，免 key）
 * - Web：LocationPicker.web.tsx（網頁版沒有管理介面，只放說明；不打包 react-native-maps）
 */
import type { JSX } from 'react';

import type { LocationPickerProps } from './LocationPicker.types';

export declare function LocationPicker(props: LocationPickerProps): JSX.Element;
export type { LocationPickerProps };
