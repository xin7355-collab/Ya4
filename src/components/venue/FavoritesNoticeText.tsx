/**
 * 收藏操作的短暫訊息（沒存成功、已達上限）。
 * role="alert"（網頁）與 live region（Android）讓螢幕閱讀器自動念出；iOS 由 useFavoritesNotice 主動念。
 * 使用處請以 `key={flash.key}` 渲染，同一句話再次出現時會重新掛載、再念一次。
 */
import { AppText } from '@/components/common/AppText';
import type { FavoritesFlashState } from '@/features/favorites/useFavoritesNotice';

export function FavoritesNoticeText({ flash }: { flash: FavoritesFlashState }) {
  return (
    <AppText
      variant="captionStrong"
      color={flash.kind === 'save_failed' ? 'danger' : 'text'}
      accessibilityRole="alert"
      accessibilityLiveRegion="polite">
      {flash.message}
    </AppText>
  );
}
