import { create } from 'zustand'

interface RecalledMessageStore {
  /** Ids of messages recalled since the app started, so media already on screen can be dropped. */
  recalledMessageIds: ReadonlySet<string>
  markRecalled: (messageId: string) => void
}

export const useRecalledMessageStore = create<RecalledMessageStore>()((set) => ({
  recalledMessageIds: new Set<string>(),
  markRecalled: (messageId) =>
    set((state) =>
      state.recalledMessageIds.has(messageId)
        ? state
        : { recalledMessageIds: new Set([...state.recalledMessageIds, messageId]) },
    ),
}))
