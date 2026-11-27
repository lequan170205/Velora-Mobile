// Pure rules behind the inbox home screen, kept free of React so they can be tested.

import { normalizeSearchText } from './searchText'

import type { Conversation } from '../types/conversation.types'

export type InboxFilter = 'all' | 'unread' | 'groups'

export type InboxEmptyVariant =
  'loading' | 'unknown' | 'no-friends' | 'has-requests' | 'has-friends'

export interface HomePerson {
  id: string
  name: string
  picture?: string | undefined
  username?: string | undefined
  /** Set when a direct conversation with this person already exists. */
  conversationId?: string | undefined
}

/**
 * What an inbox with no conversations should offer. `friendCount` is undefined until the friends
 * list is known: never tell someone they have no friends just because the request failed.
 */
export function getInboxEmptyVariant({
  friendCount,
  requestCount,
  hasFriendsError,
}: {
  friendCount: number | undefined
  requestCount: number
  hasFriendsError: boolean
}): InboxEmptyVariant {
  if (friendCount === undefined) return hasFriendsError ? 'unknown' : 'loading'
  if (friendCount > 0) return 'has-friends'
  return requestCount > 0 ? 'has-requests' : 'no-friends'
}

/** The header offers a new group only when there can be someone to put in it. */
export function getHeaderAction(friendCount: number | undefined): 'new-group' | 'find-people' {
  return friendCount === 0 ? 'find-people' : 'new-group'
}

export function filterInboxConversations(
  conversations: Conversation[],
  filter: InboxFilter,
): Conversation[] {
  if (filter === 'unread') {
    return conversations.filter((conversation) => (conversation.unreadCount ?? 0) > 0)
  }
  if (filter === 'groups') {
    return conversations.filter((conversation) => conversation.isGroup)
  }
  return conversations
}

/**
 * Whether a conversation answers a search, by the same rule the server uses: a named group by its
 * name, anything else by the other people in it (display name, username, e-mail handle). Accents
 * and case are ignored. Used to filter what is loaded while the server answers, and to double-check
 * what it sends back.
 */
export function conversationMatchesSearch(
  conversation: Conversation,
  query: string,
  viewerId: string | undefined,
): boolean {
  const term = normalizeSearchText(query)
  if (!term) return true

  const includesTerm = (text: string | null | undefined) => normalizeSearchText(text).includes(term)

  if (conversation.isGroup && conversation.name?.trim()) {
    return includesTerm(conversation.name)
  }

  const participants = conversation.participants ?? []
  const others = participants.filter((participant) => participant.id !== viewerId)
  // A chat with yourself has no one else in it.
  return (others.length ? others : participants).some((participant) => {
    const { username } = participant as { username?: string | null }
    return [
      participant.name,
      participant.fullName,
      username,
      participant.email?.split('@')[0],
    ].some(includesTerm)
  })
}

/**
 * People shown above the list: friends and direct-chat partners, once each. Online people come
 * first, then people already being chatted with (in inbox order), then the other friends.
 */
export function buildPeopleRail({
  conversations,
  currentUserId,
  friends,
  onlineUserIds,
  excludedUserId,
  limit = 14,
}: {
  conversations: Conversation[]
  currentUserId: string | undefined
  friends: HomePerson[]
  onlineUserIds: ReadonlySet<string>
  excludedUserId?: string | undefined
  limit?: number
}): HomePerson[] {
  const people = new Map<string, HomePerson>()

  for (const conversation of conversations) {
    if (conversation.isGroup) continue

    const other = conversation.participants?.find((participant) => participant.id !== currentUserId)
    if (!other || people.has(other.id)) continue

    people.set(other.id, {
      id: other.id,
      name: other.name || other.fullName || other.email?.split('@')[0] || '?',
      picture: other.picture || undefined,
      conversationId: conversation.id,
    })
  }

  for (const friend of friends) {
    const existing = people.get(friend.id)
    people.set(friend.id, existing ? { ...friend, ...existing } : friend)
  }

  if (excludedUserId) people.delete(excludedUserId)

  // Array sort is stable, so each group keeps the order it was collected in.
  return [...people.values()]
    .sort((a, b) => Number(onlineUserIds.has(b.id)) - Number(onlineUserIds.has(a.id)))
    .slice(0, limit)
}

export function getGreeting(date: Date): string {
  const hour = date.getHours()
  if (hour >= 5 && hour < 12) return 'Good morning'
  if (hour >= 12 && hour < 18) return 'Good afternoon'
  return 'Good evening'
}
