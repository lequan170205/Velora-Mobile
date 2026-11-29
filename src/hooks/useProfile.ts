import { useMutation } from '@tanstack/react-query'

import { mediaApi } from '../api/media.api'
import { userApi } from '../api/user.api'
import { useAuthStore } from '../stores/authStore'

import type { UserProfileUpdateInput } from '../types/user.types'

export function useUpdateProfile() {
  const { user, hydrateAuth } = useAuthStore()

  return useMutation({
    mutationFn: (data: UserProfileUpdateInput) => {
      if (!user) throw new Error('Not logged in')
      return userApi.update(user.id, data)
    },
    onSuccess: async () => {
      await hydrateAuth({ silent: true, fresh: true })
    },
  })
}

export function useUpdateAvatar() {
  const { user, hydrateAuth, setUser } = useAuthStore()

  return useMutation({
    mutationFn: async (fileUri: string) => {
      if (!user) throw new Error('Not logged in')

      const fileName = fileUri.split('/').pop() || 'avatar.jpg'
      const normalizedFileName = fileName.toLowerCase()
      const mimeType = normalizedFileName.endsWith('.png')
        ? 'image/png'
        : normalizedFileName.endsWith('.webp')
          ? 'image/webp'
          : 'image/jpeg'

      const { key, uploadUrl } = await mediaApi.getAvatarUploadUrl({ fileType: mimeType })

      const resp = await fetch(fileUri)
      const blob = await resp.blob()
      const uploadResponse = await fetch(uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': mimeType },
        body: blob,
      })
      if (!uploadResponse.ok) {
        throw new Error(`Avatar upload failed (${uploadResponse.status})`)
      }

      const result = await userApi.updateAvatar({ avatarKey: key })
      return result
    },
    onSuccess: async (result) => {
      // auth-service caches /auth/me for up to 30s and the avatar route does not evict it,
      // so a refetch here returns the old picture. Use the URL the update just returned.
      const current = useAuthStore.getState().user
      if (result?.picture && current) {
        setUser({ ...current, picture: result.picture })
        return
      }
      await hydrateAuth({ silent: true, fresh: true })
    },
  })
}
