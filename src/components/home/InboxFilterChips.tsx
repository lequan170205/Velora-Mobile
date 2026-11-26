import React from 'react'
import { View } from 'react-native'

import { cn } from '../../lib/cn'
import { AppPressable } from '../base/AppPressable'
import { AppText } from '../base/AppText'

import type { InboxFilter } from '../../lib/inboxHome'

const FILTERS: { value: InboxFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'unread', label: 'Unread' },
  { value: 'groups', label: 'Groups' },
]

export function InboxFilterChips({
  onChange,
  unreadCount,
  value,
}: {
  onChange: (filter: InboxFilter) => void
  /** Conversations with unread messages. */
  unreadCount: number
  value: InboxFilter
}) {
  return (
    <View className="flex-row gap-2 px-5 pb-2 pt-3">
      {FILTERS.map((filter) => {
        const isActive = filter.value === value
        const count = filter.value === 'unread' ? unreadCount : 0

        return (
          <AppPressable
            key={filter.value}
            className={cn(
              'h-9 flex-row items-center rounded-full px-4',
              isActive ? 'bg-brand' : 'bg-surface-muted',
            )}
            onPress={() => onChange(filter.value)}
            accessibilityRole="button"
            accessibilityState={{ selected: isActive }}
            accessibilityLabel={
              count > 0 ? `${filter.label}, ${count} conversations` : filter.label
            }
          >
            <AppText
              className={cn(
                'text-sm2 font-semibold',
                isActive ? 'text-white' : 'text-text-secondary',
              )}
            >
              {filter.label}
            </AppText>
            {count > 0 ? (
              <View
                className={cn(
                  'ml-1.5 min-w-5 items-center justify-center rounded-full px-1.5',
                  isActive ? 'bg-white' : 'bg-brand',
                )}
              >
                <AppText
                  className={cn('text-xs2 font-bold', isActive ? 'text-brand-text' : 'text-white')}
                >
                  {count > 99 ? '99+' : count}
                </AppText>
              </View>
            ) : null}
          </AppPressable>
        )
      })}
    </View>
  )
}
