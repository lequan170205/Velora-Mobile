export const queryKeys = {
  conversations: {
    all: ['conversations'] as const,
    detail: (id: string) => ['conversations', id] as const,
    messages: (id: string) => ['conversations', id, 'messages'] as const,
    messagesAroundRoot: (id: string) => ['conversations', id, 'messagesAround'] as const,
    messagesAround: (id: string, anchorMessageId: string) =>
      ['conversations', id, 'messagesAround', anchorMessageId] as const,
    members: (id: string) => ['conversations', id, 'members'] as const,
  },
  friends: {
    all: ['friends'] as const,
    viewer: (viewerId: string) => ['friends', viewerId] as const,
    list: (viewerId: string, targetUserId: string) =>
      ['friends', viewerId, 'list', targetUserId] as const,
    incoming: (viewerId: string) => ['friends', viewerId, 'incoming', 'pages'] as const,
    outgoing: (viewerId: string) => ['friends', viewerId, 'outgoing', 'pages'] as const,
    blocked: (viewerId: string) => ['friends', viewerId, 'blocked', 'pages'] as const,
    status: (viewerId: string, targetUserId: string) =>
      ['friends', viewerId, 'status', targetUserId] as const,
  },
  reels: {
    all: ['reels'] as const,
    comments: (viewerId: string, reelId: string) =>
      ['reels', viewerId, 'comments', reelId] as const,
    viewerFeeds: (viewerId: string) => ['reels', viewerId] as const,
    friends: (viewerId: string) => ['reels', viewerId, 'friends'] as const,
    lists: (viewerId: string) => ['reels', viewerId, 'list'] as const,
    list: (viewerId: string, params?: Record<string, unknown>) =>
      ['reels', viewerId, 'list', params ?? {}] as const,
    recommended: (viewerId: string, excludeRecentlySeen = true) =>
      ['reels', viewerId, 'recommended', { excludeRecentlySeen }] as const,
    contexts: (viewerId: string) => ['reels', viewerId, 'context'] as const,
    context: (viewerId: string, id: string, params?: Record<string, unknown>) =>
      ['reels', viewerId, 'context', id, params ?? {}] as const,
    pendingCreated: (viewerId: string) => ['reels', viewerId, 'pending-created'] as const,
    detail: (viewerId: string, id: string) => ['reels', viewerId, 'detail', id] as const,
    status: (viewerId: string, id: string) => ['reels', viewerId, 'status', id] as const,
    subtitles: (viewerId: string, id: string, language: string) =>
      ['reels', viewerId, 'subtitles', id, language] as const,
    askQuestions: (viewerId: string, id: string) =>
      ['reels', viewerId, 'ask-questions', id] as const,
    seriesLists: (viewerId: string) => ['reels', viewerId, 'series-list'] as const,
    seriesList: (viewerId: string, params?: Record<string, unknown>) =>
      ['reels', viewerId, 'series-list', params ?? {}] as const,
    series: (viewerId: string, id: string) => ['reels', viewerId, 'series', id] as const,
    allSeriesEpisodePages: (viewerId: string) => ['reels', viewerId, 'series-episodes'] as const,
    seriesEpisodePages: (viewerId: string, id: string) =>
      ['reels', viewerId, 'series-episodes', id] as const,
    seriesEpisodes: (viewerId: string, id: string, aroundReelId?: string) =>
      ['reels', viewerId, 'series-episodes', id, { aroundReelId: aroundReelId ?? null }] as const,
    allSeriesCandidates: (viewerId: string) => ['reels', viewerId, 'series-candidates'] as const,
    seriesCandidates: (viewerId: string, seriesId: string) =>
      ['reels', viewerId, 'series-candidates', seriesId] as const,
    seriesCandidateList: (viewerId: string, seriesId: string, params?: Record<string, unknown>) =>
      ['reels', viewerId, 'series-candidates', seriesId, params ?? {}] as const,
  },
  search: {
    all: ['search'] as const,
    global: (q: string, type: 'all' | 'users' | 'reels' | 'tags', limit?: number) =>
      ['search', 'global', { q, type, limit: limit ?? null }] as const,
    users: (q: string, limit?: number) => ['search', 'users', { q, limit: limit ?? null }] as const,
    suggestions: (type: 'all' | 'users' | 'reels' | 'tags', limit?: number) =>
      ['search', 'suggestions', { type, limit: limit ?? null }] as const,
    tags: (q: string, limit?: number) => ['search', 'tags', { q, limit: limit ?? null }] as const,
    tagReels: (tag: string, limit?: number) =>
      ['search', 'tag-reels', { tag, limit: limit ?? null }] as const,
  },
  users: {
    all: ['users'] as const,
    detail: (id: string) => ['users', id] as const,
    discover: (query: string) => ['users', 'discover', query] as const,
    recommended: (params: { userId?: string | null; feedSessionId: string; limit: number }) =>
      [
        'users',
        'recommended',
        {
          userId: params.userId ?? 'anonymous',
          feedSessionId: params.feedSessionId,
          limit: params.limit,
        },
      ] as const,
    publicProfile: (username: string) => ['users', 'public', username] as const,
    usernameAvailability: (username: string) =>
      ['users', 'username-availability', username] as const,
  },
  calls: {
    all: ['calls'] as const,
    viewer: (viewerId: string) => ['calls', viewerId] as const,
    history: (viewerId: string) => ['calls', viewerId, 'history'] as const,
    missedCount: (viewerId: string) => ['calls', viewerId, 'missed-count'] as const,
  },
}
