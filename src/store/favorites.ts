/**
 * 收藏（本機版，P1）：Zustand persist → SQLite kv（ADR-0006；網頁為 localStorage）。
 * 資料只存在這支手機；P1b 登入後再同步到 Supabase favorites 表。
 */
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { kvStorage } from '@/services/storage/kv';

export interface FavoriteVenue {
  id: string;
  name: string;
  countyName: string;
  districtName: string;
  isDemo: boolean;
  /** ISO 時間 */
  addedAt: string;
}

interface FavoritesState {
  items: FavoriteVenue[];
  /** 加入或移除；回傳操作後是否為收藏 */
  toggle: (venue: Omit<FavoriteVenue, 'addedAt'>) => boolean;
  remove: (id: string) => void;
  clear: () => void;
}

export const useFavoritesStore = create<FavoritesState>()(
  persist(
    (set, get) => ({
      items: [],
      toggle: (venue) => {
        const exists = get().items.some((f) => f.id === venue.id);
        if (exists) {
          set({ items: get().items.filter((f) => f.id !== venue.id) });
          return false;
        }
        set({ items: [{ ...venue, addedAt: new Date().toISOString() }, ...get().items] });
        return true;
      },
      remove: (id) => set({ items: get().items.filter((f) => f.id !== id) }),
      clear: () => set({ items: [] }),
    }),
    {
      name: 'vendorlife.favorites.v1',
      storage: createJSONStorage(() => kvStorage),
      version: 1,
      partialize: (s) => ({ items: s.items }),
    },
  ),
);

export function useIsFavorite(id: string | undefined): boolean {
  return useFavoritesStore((s) => (id ? s.items.some((f) => f.id === id) : false));
}
