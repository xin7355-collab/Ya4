/**
 * 網頁鍵盤操作：橫向捲動列（區域 chip、找攤位篩選列）裡被 Tab 聚焦的元素，
 * 瀏覽器不一定會把它完整捲進可視範圍，焦點會被捲動容器切掉一半（WCAG 2.4.11 焦點不被遮蔽）。
 * 聚焦時主動 scrollIntoView（只捲到「剛好看得到」，不跳動）。
 *
 * iOS／Android 不需要：VoiceOver／TalkBack 移動焦點時系統會自動捲動。
 */
import { Platform, type NativeSyntheticEvent, type TargetedEvent } from 'react-native';

interface ScrollableTarget {
  scrollIntoView?: (opts: { block: 'nearest'; inline: 'nearest' }) => void;
}

export function revealOnFocus(e: NativeSyntheticEvent<TargetedEvent>): void {
  if (Platform.OS !== 'web') return;
  // react-native-web 傳進來的是 DOM focus 事件：currentTarget／target 就是按鈕本身
  const ev = e as unknown as { currentTarget?: ScrollableTarget; nativeEvent?: { target?: ScrollableTarget } };
  const el = ev.currentTarget ?? ev.nativeEvent?.target;
  el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}
