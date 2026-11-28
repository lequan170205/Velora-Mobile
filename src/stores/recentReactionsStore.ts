import AsyncStorage from '@react-native-async-storage/async-storage'
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'

const MAX_RECENT_REACTIONS = 16

interface RecentReactionsState {
  recent: string[]
  recordReaction: (emoji: string) => void
}

/** Emojis this device reacted with most recently, newest first. */
export const useRecentReactionsStore = create<RecentReactionsState>()(
  persist(
    (set) => ({
      recent: [],
      recordReaction: (emoji) =>
        set((state) => ({
          recent: [emoji, ...state.recent.filter((item) => item !== emoji)].slice(
            0,
            MAX_RECENT_REACTIONS,
          ),
        })),
    }),
    {
      name: 'recent-reactions-storage',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => ({ recent: state.recent }),
    },
  ),
)
