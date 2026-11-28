import AsyncStorage from '@react-native-async-storage/async-storage'
import { randomUUID as createPublishIntentId } from 'expo-crypto'
import * as Haptics from 'expo-haptics'
import * as ImagePicker from 'expo-image-picker'
import { useRouter } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Alert } from 'react-native'

import { reelsApi } from '../api/reels.api'
import {
  DEFAULT_REEL_EDIT_STATE,
  getReelCreatorDraftKey,
  MAX_CAPTION_LENGTH,
  bannedHashtags,
  durationOptions,
  hashtagSuggestions,
  mentionSuggestions,
} from '../constants/reel-creator'
import { allowedVideoTypes } from '../constants/reels'
import {
  commitLocalReelPlayback,
  discardPreparedLocalReelSource,
  prepareLocalReelSource,
  getLocalReelPlaybackAuthGeneration,
} from '../lib/localReelPlayback'
import {
  buildReelEditPayload,
  buildDerivedTitle,
  buildTimelineFrames,
  getComposerToken,
  getClientObservedDurationMs,
  getTrimmedThumbnailFrame,
  getOrientationMessage,
  getVideoDurationMs,
  replaceComposerToken,
} from '../lib/reel-creator'
import { sanitizeReelEditState } from '../lib/reel-crop-geometry'
import { sanitizeTrim } from '../lib/reel-trim-geometry'
import {
  cancelReelPublishOperation,
  createReelPublishOperation,
  getPendingReelPublishOperation,
  removeReelPublishOperation,
  saveReelPublishOperation,
} from '../lib/reelPublishPersistence'
import { extractHashtags, resolveAllowedVideoType, stripHashtagsFromCaption } from '../lib/reels'
import { useAuthStore } from '../stores/authStore'

import { useAddReelToSeries, useCreateReel, useCreateReelSeries } from './useReels'

import type { ReelVideoProgress } from '../components/reels/ReelVideo'
import type { ReelPublishCompletedStep } from '../lib/reelPublishPersistence'
import type {
  CreateStage,
  DraftState,
  ImportState,
  ReelEditState,
  ReelPublishSource,
  ReelSeriesDraftSelection,
  StoredAsset,
  TimelineFrame,
} from '../types/reel-creator'
import type { Reel, ReelVisibility } from '../types/reel.types'

const DEFAULT_DURATION = durationOptions[1]

export function useReelCreator() {
  const router = useRouter()
  const viewerId = useAuthStore((state) => state.user?.id ?? null)
  const hydrateCompletedRef = useRef(false)
  const publishLockRef = useRef<Promise<void> | null>(null)
  const autoResumedPublishIntentRef = useRef<string | null>(null)
  const [stage, setStage] = useState<CreateStage>('capture')
  const [selectedAsset, setSelectedAsset] = useState<StoredAsset | null>(null)
  const [thumbnailUri, setThumbnailUri] = useState<string | null>(null)
  const [timelineFrames, setTimelineFrames] = useState<TimelineFrame[]>([])
  const [isPreviewMuted, setIsPreviewMuted] = useState(false)
  const [selectedDuration, setSelectedDuration] = useState(DEFAULT_DURATION)
  const [title, setTitle] = useState('')
  const [caption, setCaption] = useState('')
  const [visibility, setVisibility] = useState<ReelVisibility>('public')
  const [seriesSelection, setSeriesSelectionState] = useState<ReelSeriesDraftSelection | null>(null)
  const [editState, setEditState] = useState<ReelEditState>(DEFAULT_REEL_EDIT_STATE)
  const [videoDurationSeconds, setVideoDurationSeconds] = useState(0)
  const [videoPlaybackPosition, setVideoPlaybackPosition] = useState(0)
  const [importState, setImportState] = useState<ImportState>({
    active: false,
    label: '',
    progress: 0,
  })
  const [captureHint, setCaptureHint] = useState('Record a clip or choose one from your gallery')
  const [availableDraft, setAvailableDraft] = useState<DraftState | null>(null)
  const [draftSavedAt, setDraftSavedAt] = useState<number | null>(null)
  const [draftSaveStatus, setDraftSaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle')
  const [didRestoreDraft, setDidRestoreDraft] = useState(false)
  const [isPublishing, setIsPublishing] = useState(false)
  const [pendingPublishOperation, setPendingPublishOperation] =
    useState<Awaited<ReturnType<typeof getPendingReelPublishOperation>>>(null)
  const [publishStorageError, setPublishStorageError] = useState<Error | null>(null)
  const [publishHydrationComplete, setPublishHydrationComplete] = useState(false)
  const { mutateAsync: createReelAsync, isPending: isCreatingReel, step } = useCreateReel()
  const { mutateAsync: createReelSeriesAsync, isPending: isCreatingSeries } = useCreateReelSeries()
  const { mutateAsync: addReelToSeriesAsync, isPending: isAddingToSeries } = useAddReelToSeries()
  const isPending = isPublishing || isCreatingReel || isCreatingSeries || isAddingToSeries

  const selectedAssetType = useMemo(
    () =>
      resolveAllowedVideoType(
        selectedAsset?.mimeType,
        selectedAsset?.fileName ?? selectedAsset?.uri,
      ),
    [selectedAsset],
  )
  const extractedTags = useMemo(() => extractHashtags(caption), [caption])
  const sanitizedDescription = useMemo(() => stripHashtagsFromCaption(caption), [caption])
  const captionToken = useMemo(() => getComposerToken(caption), [caption])
  const publishProgressLabel = isCreatingReel
    ? step === 'uploading'
      ? 'Uploading reel...'
      : 'Publishing...'
    : isCreatingSeries
      ? 'Creating series...'
      : isAddingToSeries
        ? 'Adding episode...'
        : 'Publish reel'
  const orientationMessage = useMemo(() => getOrientationMessage(selectedAsset), [selectedAsset])
  const observedSourceDurationMs = useMemo(
    () => getVideoDurationMs(selectedAsset, videoDurationSeconds),
    [selectedAsset, videoDurationSeconds],
  )
  const previewThumbnailUri = useMemo(() => {
    if (!editState.trim) {
      return thumbnailUri
    }

    return getTrimmedThumbnailFrame(timelineFrames, editState.trim)?.uri ?? null
  }, [editState.trim, thumbnailUri, timelineFrames])
  const filteredComposerSuggestions = useMemo(() => {
    if (!captionToken) {
      return hashtagSuggestions.slice(0, 4).map((tag) => `#${tag}`)
    }

    if (captionToken.startsWith('#')) {
      const query = captionToken.replace(/^#/, '').toLowerCase()
      return hashtagSuggestions
        .filter((item) => item.includes(query))
        .slice(0, 6)
        .map((item) => `#${item}`)
    }

    if (captionToken.startsWith('@')) {
      const query = captionToken.replace(/^@/, '').toLowerCase()
      return mentionSuggestions
        .filter((item) => item.includes(query))
        .slice(0, 6)
        .map((item) => `@${item}`)
    }

    return []
  }, [captionToken])

  const setSeriesSelection = useCallback((selection: ReelSeriesDraftSelection | null) => {
    setSeriesSelectionState(selection)
    if (selection) {
      setVisibility(selection.visibility)
    }
  }, [])

  const pulseHaptic = useCallback(
    (style: Haptics.ImpactFeedbackStyle = Haptics.ImpactFeedbackStyle.Light) => {
      void Haptics.impactAsync(style).catch(() => undefined)
    },
    [],
  )

  const resetCreatorState = useCallback(() => {
    setStage('capture')
    setSelectedAsset(null)
    setThumbnailUri(null)
    setTimelineFrames([])
    setIsPreviewMuted(false)
    setSelectedDuration(DEFAULT_DURATION)
    setTitle('')
    setCaption('')
    setVisibility('public')
    setSeriesSelectionState(null)
    setEditState(DEFAULT_REEL_EDIT_STATE)
    setVideoDurationSeconds(0)
    setVideoPlaybackPosition(0)
    setImportState({
      active: false,
      label: '',
      progress: 0,
    })
    setCaptureHint('Record a clip or choose one from your gallery')
    setAvailableDraft(null)
    setDraftSavedAt(null)
    setDraftSaveStatus('idle')
    setDidRestoreDraft(false)
    setPendingPublishOperation(null)
  }, [])

  const saveDraftSnapshot = useCallback(
    async (nextDraft: DraftState | null) => {
      if (!viewerId) {
        return
      }

      const draftStorageKey = getReelCreatorDraftKey(viewerId)

      if (!nextDraft) {
        await AsyncStorage.removeItem(draftStorageKey)
        setAvailableDraft(null)
        setDraftSavedAt(null)
        return
      }

      await AsyncStorage.setItem(draftStorageKey, JSON.stringify(nextDraft))
      setAvailableDraft(nextDraft)
      setDraftSavedAt(nextDraft.savedAt)
    },
    [viewerId],
  )

  const buildDraftSnapshot = useCallback(
    (savedAt: number): DraftState | null =>
      selectedAsset
        ? {
            stage,
            asset: selectedAsset,
            title,
            caption,
            visibility,
            seriesSelection,
            durationOption: selectedDuration,
            editState,
            savedAt,
          }
        : null,
    [
      caption,
      editState,
      selectedAsset,
      selectedDuration,
      seriesSelection,
      stage,
      title,
      visibility,
    ],
  )

  const applySelectedAsset = useCallback(
    async (
      asset: StoredAsset,
      {
        label,
        stageAfterImport = 'edit',
        showOverlay = true,
        captureMessage = 'Clip attached. Review it and continue when ready.',
        editState: restoredEditState,
      }: {
        label: string
        stageAfterImport?: CreateStage
        showOverlay?: boolean
        captureMessage?: string
        editState?: ReelEditState
      },
    ) => {
      const resolvedType = resolveAllowedVideoType(asset.mimeType, asset.fileName ?? asset.uri)

      if (!resolvedType) {
        Alert.alert(
          'Unsupported video',
          `Please use one of these formats: ${allowedVideoTypes.join(', ')}`,
        )
        return
      }

      const storedAsset: StoredAsset = {
        uri: asset.uri,
        fileName: asset.fileName ?? null,
        mimeType: resolvedType,
        duration: asset.duration ?? null,
        width: asset.width ?? null,
        height: asset.height ?? null,
      }

      if (showOverlay) {
        setImportState({
          active: true,
          label,
          progress: 0.2,
        })
      } else {
        setImportState({
          active: false,
          label: '',
          progress: 0,
        })
      }
      setSelectedAsset(storedAsset)
      setStage(stageAfterImport)
      setEditState(
        sanitizeReelEditState(
          restoredEditState ?? DEFAULT_REEL_EDIT_STATE,
          storedAsset.width ?? undefined,
          storedAsset.height ?? undefined,
          storedAsset.duration ?? undefined,
        ),
      )
      setVideoPlaybackPosition(0)
      setVideoDurationSeconds(0)
      setIsPreviewMuted(false)
      setCaptureHint(captureMessage)

      try {
        const frames = await buildTimelineFrames(storedAsset)
        const fallbackFrame = frames[0]?.uri ?? storedAsset.uri
        setTimelineFrames(frames.length > 0 ? frames : [{ uri: fallbackFrame, timeMs: 0 }])
        setThumbnailUri(fallbackFrame)
      } catch {
        setTimelineFrames([{ uri: storedAsset.uri, timeMs: 0 }])
        setThumbnailUri(storedAsset.uri)
      }

      if (showOverlay) {
        setImportState({
          active: true,
          label: 'Preview ready',
          progress: 1,
        })
        setTimeout(() => {
          setImportState({
            active: false,
            label: '',
            progress: 0,
          })
        }, 220)
      }
    },
    [],
  )

  const handlePickFromLibrary = useCallback(async () => {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync()

    if (permission.status !== 'granted') {
      Alert.alert(
        'Library permission needed',
        'Velora needs media library access to import a reel from your device.',
      )
      return
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['videos'],
      allowsEditing: false,
      quality: 1,
      // iOS only (Android ignores it). MediumQuality re-encoded imports to ~360x480, and the server
      // never upscales, so those reels stayed blurry. 1080p H.264 keeps full quality while still
      // converting 4K/HEVC/HDR library clips into something every player and the encoder accept.
      videoExportPreset: ImagePicker.VideoExportPreset.H264_1920x1080,
      videoMaxDuration: 90,
    })

    if (result.canceled || result.assets.length === 0) {
      return
    }

    pulseHaptic()
    setDidRestoreDraft(false)
    await applySelectedAsset(result.assets[0], {
      label: 'Importing video from gallery',
    })
  }, [applySelectedAsset, pulseHaptic])

  const handleCameraRecordingComplete = useCallback(
    async (uri: string) => {
      pulseHaptic(Haptics.ImpactFeedbackStyle.Medium)
      setDidRestoreDraft(false)
      await applySelectedAsset(
        {
          uri,
          fileName: `velora-reel-${Date.now()}.mp4`,
          mimeType: 'video/mp4',
          duration: selectedDuration * 1000,
          width: 1080,
          height: 1920,
        },
        {
          label: 'Preparing camera clip',
        },
      )
    },
    [applySelectedAsset, pulseHaptic, selectedDuration],
  )

  const handleInsertComposerSuggestion = useCallback(
    (value: string) => {
      setCaption((current) => replaceComposerToken(current, value))
      pulseHaptic()
    },
    [pulseHaptic],
  )

  const handleSaveDraftManually = useCallback(async () => {
    const nextDraft = buildDraftSnapshot(Date.now())

    if (!nextDraft) {
      Alert.alert('No clip attached', 'Record or import a reel before saving a draft.')
      return
    }

    setDraftSaveStatus('saving')

    try {
      await saveDraftSnapshot(nextDraft)
      pulseHaptic()
      setDraftSaveStatus('saved')
      setCaptureHint('Draft saved on this device.')
    } catch {
      setDraftSaveStatus('idle')
      Alert.alert('Draft not saved', 'Velora could not save this draft on your device.')
    }
  }, [buildDraftSnapshot, pulseHaptic, saveDraftSnapshot])

  const handleResumeDraft = useCallback(async () => {
    if (!availableDraft?.asset) {
      return
    }

    setTitle(availableDraft.title ?? '')
    setCaption(availableDraft.caption ?? '')
    setVisibility(availableDraft.visibility ?? 'public')
    setSeriesSelectionState(availableDraft.seriesSelection ?? null)
    setSelectedDuration(availableDraft.durationOption ?? DEFAULT_DURATION)
    setDraftSavedAt(availableDraft.savedAt ?? Date.now())
    setDidRestoreDraft(true)

    await applySelectedAsset(availableDraft.asset, {
      label: 'Restoring draft',
      stageAfterImport: availableDraft.stage === 'publish' ? 'publish' : 'edit',
      showOverlay: false,
      captureMessage: 'Saved draft loaded. Review this clip or continue posting.',
      editState: sanitizeReelEditState(
        availableDraft.editState,
        availableDraft.asset.width ?? undefined,
        availableDraft.asset.height ?? undefined,
        availableDraft.asset.duration ?? undefined,
      ),
    })
  }, [applySelectedAsset, availableDraft])

  const handleDiscardDraft = useCallback(() => {
    const message = pendingPublishOperation
      ? 'This stops local retries for the pending publish. Any remote Reel already created is kept.'
      : selectedAsset
        ? 'This removes the attached video and clears the saved draft.'
        : 'This clears the saved draft from this device.'

    Alert.alert('Discard draft?', message, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Discard',
        style: 'destructive',
        onPress: async () => {
          try {
            if (pendingPublishOperation && viewerId) {
              await cancelReelPublishOperation(viewerId, pendingPublishOperation.publishIntentId)
              await discardPreparedLocalReelSource(
                viewerId,
                pendingPublishOperation.publishIntentId,
              )
            }
          } catch {
            Alert.alert(
              'Publish recovery needed',
              'The saved publish could not be cancelled safely. Please retry.',
            )
            return
          }
          resetCreatorState()
          void saveDraftSnapshot(null)
        },
      },
    ])
  }, [pendingPublishOperation, resetCreatorState, saveDraftSnapshot, selectedAsset, viewerId])

  const handlePublish = useCallback(async () => {
    if (publishLockRef.current) {
      return
    }

    let releaseLock!: () => void
    const lock = new Promise<void>((resolve) => {
      releaseLock = resolve
    })
    publishLockRef.current = lock
    setIsPublishing(true)
    const authGeneration = getLocalReelPlaybackAuthGeneration()
    const assertPublisher = () => {
      const auth = useAuthStore.getState()
      if (
        !auth.isAuthenticated ||
        auth.user?.id !== viewerId ||
        getLocalReelPlaybackAuthGeneration() !== authGeneration
      ) {
        throw new Error('Your account changed during publishing. Sign in to resume this publish.')
      }
    }

    try {
      if (!viewerId) {
        Alert.alert('Sign in required', 'Sign in before publishing a reel.')
        return
      }

      if (!publishHydrationComplete) {
        Alert.alert('Restoring publish', 'Velora is checking for a saved publish before retrying.')
        return
      }

      if (publishStorageError) {
        Alert.alert(
          'Publish recovery needed',
          publishStorageError.message ||
            'Velora could not safely read the saved publish. Keep this app data and contact support before retrying.',
        )
        return
      }

      if (pendingPublishOperation?.requiresCancellation) {
        Alert.alert('Publish expired', 'Discard the saved publish before starting a new publish.', [
          { text: 'Keep', style: 'cancel' },
          { text: 'Discard saved publish', onPress: handleDiscardDraft },
        ])
        return
      }

      if (!selectedAsset) {
        Alert.alert('Select a video', 'Record or import a vertical video before publishing.')
        setStage('capture')
        return
      }

      if (!selectedAssetType) {
        Alert.alert(
          'Unsupported video',
          `Please use one of these formats: ${allowedVideoTypes.join(', ')}`,
        )
        return
      }

      const finalTitle = title.trim() || buildDerivedTitle(caption)

      if (!finalTitle) {
        Alert.alert('Title required', 'Add a title or caption before publishing this reel.')
        return
      }

      if (caption.length > MAX_CAPTION_LENGTH) {
        Alert.alert('Caption too long', `Keep your caption under ${MAX_CAPTION_LENGTH} characters.`)
        return
      }

      const blockedTags = extractedTags.filter((tag) => bannedHashtags.includes(tag))

      if (blockedTags.length > 0) {
        Alert.alert(
          'Banned hashtags',
          `Remove these hashtags before publishing: ${blockedTags.join(', ')}`,
        )
        return
      }

      let effectiveVisibility = visibility
      let resolvedExistingSeries:
        | {
            id: string
            title: string
            visibility: ReelVisibility
          }
        | undefined
      let publishPayload = pendingPublishOperation?.payload
      const publishSeriesSelection = pendingPublishOperation?.seriesSelection ?? seriesSelection

      if (!pendingPublishOperation && seriesSelection?.kind === 'existing') {
        try {
          const currentSeries = await reelsApi.getSeries(seriesSelection.id)
          resolvedExistingSeries = {
            id: currentSeries.id,
            title: currentSeries.title,
            visibility: currentSeries.visibility,
          }
          effectiveVisibility = currentSeries.visibility
          setSeriesSelectionState({ kind: 'existing', ...resolvedExistingSeries })
          setVisibility(currentSeries.visibility)
        } catch {
          Alert.alert(
            'Series unavailable',
            'This series changed or is no longer available. Choose another series before publishing.',
          )
          return
        }
      } else if (!pendingPublishOperation && seriesSelection?.kind === 'new') {
        effectiveVisibility = seriesSelection.visibility
      }

      const edit = buildReelEditPayload(editState)
      const clientObservedDurationMs = getClientObservedDurationMs(
        editState.trim,
        observedSourceDurationMs,
      )

      if (!publishPayload) {
        publishPayload = {
          title: finalTitle,
          description: sanitizedDescription,
          tags: extractedTags,
          visibility: effectiveVisibility,
          clientObservedDurationMs,
          edit,
        }
      }

      let operation = pendingPublishOperation
      if (!operation) {
        const publishIntentId = createPublishIntentId()
        const source: ReelPublishSource = {
          ...selectedAsset,
          ...(previewThumbnailUri ? { localThumbnailUri: previewThumbnailUri } : {}),
        }
        const preparedSource = await prepareLocalReelSource({
          ownerId: viewerId,
          publishIntentId,
          source,
        })
        const persistedSource: ReelPublishSource = {
          ...source,
          uri: preparedSource.localUri,
          ...(preparedSource.localThumbnailUri
            ? { localThumbnailUri: preparedSource.localThumbnailUri }
            : {}),
        }
        operation = createReelPublishOperation({
          deviceId: preparedSource.deviceId,
          payload: publishPayload,
          publishIntentId,
          ...(publishSeriesSelection ? { seriesSelection: publishSeriesSelection } : {}),
          source: persistedSource,
          userId: viewerId,
        })
        operation = {
          ...operation,
          completedSteps: ['source_prepared'],
        }
        await saveReelPublishOperation(operation)
        setPendingPublishOperation(operation)
      }

      autoResumedPublishIntentRef.current = operation.publishIntentId
      let latestOperation = operation
      let didNavigateToPreview = false
      const onCheckpoint = async (checkpoint: {
        completedStep: ReelPublishCompletedStep
        mediaKey?: string
        uploadUrl?: string
        uploadUrlExpiresAt?: number
        uploadedAt?: number
        reelId?: string
        canonicalReel?: Reel
        visibilityApplied?: boolean
        resetMediaUpload?: boolean
      }) => {
        assertPublisher()
        const completedSteps = checkpoint.resetMediaUpload
          ? latestOperation.completedSteps.filter((step) => step !== 'media_uploaded')
          : latestOperation.completedSteps
        let nextOperation = {
          ...latestOperation,
          ...(checkpoint.mediaKey ? { mediaKey: checkpoint.mediaKey } : {}),
          ...(checkpoint.uploadUrl ? { uploadUrl: checkpoint.uploadUrl } : {}),
          ...(checkpoint.uploadUrlExpiresAt
            ? { uploadUrlExpiresAt: checkpoint.uploadUrlExpiresAt }
            : {}),
          ...(checkpoint.uploadedAt ? { uploadedAt: checkpoint.uploadedAt } : {}),
          ...(checkpoint.reelId ? { reelId: checkpoint.reelId } : {}),
          ...(checkpoint.canonicalReel ? { canonicalReel: checkpoint.canonicalReel } : {}),
          ...(checkpoint.visibilityApplied !== undefined
            ? { visibilityApplied: checkpoint.visibilityApplied }
            : {}),
          completedSteps: checkpoint.resetMediaUpload
            ? completedSteps
            : completedSteps.includes(checkpoint.completedStep)
              ? completedSteps
              : [...completedSteps, checkpoint.completedStep],
        }

        if (checkpoint.resetMediaUpload) {
          delete nextOperation.uploadedAt
        }

        if (checkpoint.reelId && !nextOperation.localPlaybackUri) {
          try {
            const localRecord = await commitLocalReelPlayback({
              ...(nextOperation.payload.edit ? { edit: nextOperation.payload.edit } : {}),
              ...(nextOperation.source.localThumbnailUri
                ? { localThumbnailUri: nextOperation.source.localThumbnailUri }
                : {}),
              localUri: nextOperation.source.uri,
              ownerId: viewerId,
              publishIntentId: nextOperation.publishIntentId,
              reelId: checkpoint.reelId,
              ...(typeof nextOperation.source.height === 'number'
                ? { sourceHeight: nextOperation.source.height }
                : {}),
              ...(typeof nextOperation.source.width === 'number'
                ? { sourceWidth: nextOperation.source.width }
                : {}),
            })
            nextOperation = {
              ...nextOperation,
              localPlaybackUri: localRecord.localUri,
              ...(localRecord.localThumbnailUri
                ? { localThumbnailUri: localRecord.localThumbnailUri }
                : {}),
              source: {
                ...nextOperation.source,
                uri: localRecord.localUri,
                ...(localRecord.localThumbnailUri
                  ? { localThumbnailUri: localRecord.localThumbnailUri }
                  : {}),
              },
              completedSteps: nextOperation.completedSteps.includes('local_playback_committed')
                ? nextOperation.completedSteps
                : [...nextOperation.completedSteps, 'local_playback_committed'],
            }
          } catch {
            // A missing local copy must not turn a canonical remote Reel into an unknown create.
          }
        }

        latestOperation = nextOperation
        await saveReelPublishOperation(nextOperation)
        if (
          checkpoint.completedStep === 'reel_created' &&
          checkpoint.reelId &&
          !didNavigateToPreview
        ) {
          assertPublisher()
          didNavigateToPreview = true
          router.replace({
            pathname: '/reels/[id]',
            params: { id: checkpoint.reelId, source: 'profile', returnTo: 'profile' },
          })
        }
        setPendingPublishOperation(nextOperation)
      }

      const publishEdit = publishPayload.edit ?? edit
      const payload = {
        alreadyUploaded: latestOperation.completedSteps.includes('media_uploaded'),
        clientObservedDurationMs:
          publishPayload.clientObservedDurationMs ?? clientObservedDurationMs,
        description: publishPayload.description ?? '',
        edit: publishEdit,
        ...(latestOperation.reelId && latestOperation.canonicalReel
          ? { existingReel: latestOperation.canonicalReel }
          : {}),
        fileType:
          resolveAllowedVideoType(
            latestOperation.source.mimeType,
            latestOperation.source.fileName ?? latestOperation.source.uri,
          ) ?? selectedAssetType,
        fileUri: latestOperation.source.uri,
        ...(latestOperation.localThumbnailUri
          ? { localThumbnailUri: latestOperation.localThumbnailUri }
          : {}),
        ...(latestOperation.mediaKey ? { mediaKey: latestOperation.mediaKey } : {}),
        onCheckpoint,
        publishIntentId: latestOperation.publishIntentId,
        tags: publishPayload.tags ?? [],
        title: publishPayload.title ?? finalTitle,
        ...(latestOperation.uploadUrl ? { uploadUrl: latestOperation.uploadUrl } : {}),
        ...(typeof latestOperation.uploadUrlExpiresAt === 'number'
          ? { uploadUrlExpiresAt: latestOperation.uploadUrlExpiresAt }
          : {}),
        visibility: publishPayload.visibility ?? effectiveVisibility,
        ...(latestOperation.visibilityApplied !== undefined
          ? { visibilityApplied: latestOperation.visibilityApplied }
          : {}),
      }
      let createdReel: Reel
      let publishRecoveryError: Error | null = null
      try {
        createdReel = await createReelAsync(payload)
      } catch (error) {
        const typedError = error as Error & {
          reelCreated?: boolean
          response?: { status?: number; data?: { message?: string } }
        }
        if (typedError.reelCreated && latestOperation.canonicalReel) {
          createdReel = latestOperation.canonicalReel
          publishRecoveryError = typedError
        } else {
          if (typedError.response?.status === 410) {
            assertPublisher()
            latestOperation = { ...latestOperation, requiresCancellation: true }
            await saveReelPublishOperation(latestOperation)
            setPendingPublishOperation(latestOperation)
          }
          Alert.alert(
            typedError.response?.status === 410 ? 'Publish expired' : 'Publish failed',
            typedError.response?.data?.message ||
              typedError.message ||
              'Velora could not publish this reel.',
          )
          return
        }
      }

      let attachedSeriesId: string | null = null
      assertPublisher()
      let attachmentError: unknown = publishRecoveryError

      if (!publishRecoveryError && publishSeriesSelection && !latestOperation.seriesAttached) {
        try {
          if (publishSeriesSelection.kind === 'new') {
            if (latestOperation.createdSeriesId) {
              attachedSeriesId = latestOperation.createdSeriesId
            } else {
              const createdSeries = await createReelSeriesAsync({
                title: publishSeriesSelection.title,
                ...(publishSeriesSelection.description
                  ? { description: publishSeriesSelection.description }
                  : {}),
                visibility: publishPayload.visibility ?? effectiveVisibility,
              })
              attachedSeriesId = createdSeries.id
              latestOperation = { ...latestOperation, createdSeriesId: createdSeries.id }
              await saveReelPublishOperation(latestOperation)
            }
          } else {
            attachedSeriesId = resolvedExistingSeries?.id ?? publishSeriesSelection.id
          }

          await addReelToSeriesAsync({
            seriesId: attachedSeriesId,
            data: { reelIds: [createdReel.id] },
          })
          latestOperation = {
            ...latestOperation,
            seriesAttached: true,
            completedSteps: latestOperation.completedSteps.includes('series_attached')
              ? latestOperation.completedSteps
              : [...latestOperation.completedSteps, 'series_attached'],
          }
          await saveReelPublishOperation(latestOperation)
        } catch (error) {
          attachmentError = error
          attachedSeriesId = null
        }
      }

      assertPublisher()
      if (!attachmentError) {
        await saveReelPublishOperation({ ...latestOperation, state: 'completed' })
        await removeReelPublishOperation(viewerId, latestOperation.publishIntentId)
        setPendingPublishOperation(null)
      }

      await saveDraftSnapshot(null)
      assertPublisher()
      resetCreatorState()

      if (attachedSeriesId && !didNavigateToPreview) {
        router.replace({
          pathname: '/series/[id]' as never,
          params: { id: attachedSeriesId, reelId: createdReel.id },
        })
        return
      }

      if (!didNavigateToPreview)
        router.replace({
          pathname: '/reels/[id]',
          params: { id: createdReel.id, source: 'profile', returnTo: 'profile' },
        })

      if (publishRecoveryError) {
        Alert.alert(
          'Reel published',
          'The reel is ready to watch. Resume the saved publish to retry the visibility update.',
        )
      } else if (attachmentError) {
        const message =
          (attachmentError as Error & { response?: { data?: { message?: string } } })?.response
            ?.data?.message ||
          (attachmentError as Error)?.message ||
          'The reel is published, but Velora could not add it to the series.'
        Alert.alert('Reel published', message)
      }
    } finally {
      setIsPublishing(false)
      releaseLock()
      if (publishLockRef.current === lock) {
        publishLockRef.current = null
      }
    }
  }, [
    addReelToSeriesAsync,
    caption,
    createReelAsync,
    createReelSeriesAsync,
    editState,
    extractedTags,
    handleDiscardDraft,
    observedSourceDurationMs,
    publishHydrationComplete,
    publishStorageError,
    pendingPublishOperation,
    previewThumbnailUri,
    resetCreatorState,
    router,
    sanitizedDescription,
    saveDraftSnapshot,
    selectedAsset,
    selectedAssetType,
    seriesSelection,
    title,
    viewerId,
    visibility,
  ])

  const handleEditorProgress = useCallback(
    ({ currentTime, duration }: ReelVideoProgress) => {
      if (duration > 0) {
        if (duration !== videoDurationSeconds) {
          setVideoDurationSeconds(duration)
        }

        const observedDurationMs = Math.round(duration * 1000)
        setEditState((current) => {
          if (!current.trim) {
            return current
          }

          const nextTrim = sanitizeTrim(current.trim, observedDurationMs)
          const trimDidNotChange =
            nextTrim?.startMs === current.trim.startMs && nextTrim?.endMs === current.trim.endMs

          return trimDidNotChange ? current : { ...current, trim: nextTrim }
        })
      }

      setVideoPlaybackPosition(currentTime)
    },
    [videoDurationSeconds],
  )

  useEffect(() => {
    let cancelled = false

    const hydrateDraft = async () => {
      if (!viewerId) {
        hydrateCompletedRef.current = true
        return
      }

      const draftStorageKey = getReelCreatorDraftKey(viewerId)

      try {
        const rawValue = await AsyncStorage.getItem(draftStorageKey)

        if (!rawValue || cancelled) {
          return
        }

        const draft = JSON.parse(rawValue) as Partial<DraftState>

        if (!draft.asset) {
          await AsyncStorage.removeItem(draftStorageKey)
          return
        }

        setAvailableDraft({
          stage: draft.stage ?? 'edit',
          asset: draft.asset,
          title: draft.title ?? '',
          caption: draft.caption ?? '',
          visibility: draft.visibility ?? 'public',
          seriesSelection: draft.seriesSelection ?? null,
          durationOption: draft.durationOption ?? DEFAULT_DURATION,
          editState: sanitizeReelEditState(
            draft.editState,
            draft.asset.width ?? undefined,
            draft.asset.height ?? undefined,
            draft.asset.duration ?? undefined,
          ),
          savedAt: draft.savedAt ?? Date.now(),
        })
        setDraftSavedAt(draft.savedAt ?? Date.now())
      } catch {
        await AsyncStorage.removeItem(draftStorageKey)
      } finally {
        hydrateCompletedRef.current = true
      }
    }

    void hydrateDraft()

    return () => {
      cancelled = true
    }
  }, [applySelectedAsset, viewerId])

  useEffect(() => {
    let cancelled = false

    if (!viewerId) {
      setPendingPublishOperation(null)
      setPublishStorageError(null)
      setPublishHydrationComplete(true)
      return () => {
        cancelled = true
      }
    }

    setPublishHydrationComplete(false)
    setPublishStorageError(null)

    const hydratePendingPublish = async () => {
      try {
        const operation = await getPendingReelPublishOperation(viewerId)
        if (cancelled || !operation) {
          if (!cancelled) {
            setPendingPublishOperation(null)
          }
          return
        }

        setPendingPublishOperation(operation)
        setTitle(operation.payload.title ?? '')
        setCaption(operation.payload.description ?? '')
        setVisibility(operation.payload.visibility ?? 'public')
        setSeriesSelectionState(operation.seriesSelection ?? null)

        if (!selectedAsset) {
          await applySelectedAsset(operation.source, {
            label: 'Restoring pending publish',
            stageAfterImport: 'publish',
            showOverlay: false,
            captureMessage: operation.requiresCancellation
              ? 'This publish expired. Discard it before starting a new publish.'
              : 'Pending publish restored. Velora will resume it safely.',
            editState: operation.payload.edit
              ? sanitizeReelEditState(
                  operation.payload.edit,
                  operation.source.width ?? undefined,
                  operation.source.height ?? undefined,
                  operation.source.duration ?? undefined,
                )
              : DEFAULT_REEL_EDIT_STATE,
          })
        }
      } catch (error) {
        if (!cancelled) {
          setPendingPublishOperation(null)
          setPublishStorageError(error as Error)
        }
      } finally {
        if (!cancelled) {
          setPublishHydrationComplete(true)
        }
      }
    }

    void hydratePendingPublish()

    return () => {
      cancelled = true
    }
  }, [applySelectedAsset, selectedAsset, viewerId])

  useEffect(() => {
    const operation = pendingPublishOperation
    if (
      !operation ||
      operation.requiresCancellation ||
      !selectedAsset ||
      isPublishing ||
      autoResumedPublishIntentRef.current === operation.publishIntentId
    ) {
      return
    }

    autoResumedPublishIntentRef.current = operation.publishIntentId
    void handlePublish()
  }, [handlePublish, isPublishing, pendingPublishOperation, selectedAsset])

  useEffect(() => {
    if (!hydrateCompletedRef.current || (availableDraft && !selectedAsset)) {
      return
    }

    const timer = setTimeout(() => {
      void saveDraftSnapshot(buildDraftSnapshot(Date.now()))
    }, 320)

    return () => {
      clearTimeout(timer)
    }
  }, [availableDraft, buildDraftSnapshot, saveDraftSnapshot, selectedAsset])

  useEffect(() => {
    if (!selectedAsset && stage !== 'capture') {
      setStage('capture')
    }
  }, [selectedAsset, stage])

  useEffect(() => {
    if (draftSaveStatus !== 'saved') {
      return
    }

    const timer = setTimeout(() => {
      setDraftSaveStatus('idle')
    }, 1600)

    return () => {
      clearTimeout(timer)
    }
  }, [draftSaveStatus])

  const handleClose = useCallback(() => {
    router.back()
  }, [router])

  const goToCaptureStage = useCallback(() => {
    setStage('capture')
  }, [])

  const goToEditStage = useCallback(() => {
    if (selectedAsset) {
      setStage('edit')
    }
  }, [selectedAsset])

  const goToPublishStage = useCallback(() => {
    if (selectedAsset) {
      setStage('publish')
    }
  }, [selectedAsset])

  const togglePreviewMuted = useCallback(() => {
    pulseHaptic()
    setIsPreviewMuted((current) => !current)
  }, [pulseHaptic])

  const commitEditState = useCallback(
    (nextEditState: ReelEditState) => {
      setEditState(
        sanitizeReelEditState(
          nextEditState,
          selectedAsset?.width ?? undefined,
          selectedAsset?.height ?? undefined,
          observedSourceDurationMs,
        ),
      )
      pulseHaptic(Haptics.ImpactFeedbackStyle.Medium)
    },
    [observedSourceDurationMs, pulseHaptic, selectedAsset],
  )

  const toggleEditorPlaying = useCallback(() => {
    pulseHaptic()
    setVideoPlaybackPosition((current) => current)
  }, [pulseHaptic])

  return {
    caption,
    commitEditState,
    captureHint,
    didRestoreDraft,
    draftSavedAt,
    draftSaveStatus,
    extractedTags,
    filteredComposerSuggestions,
    goToCaptureStage,
    goToEditStage,
    goToPublishStage,
    handleResumeDraft,
    handleClose,
    handleDiscardDraft,
    handleEditorProgress,
    handleInsertComposerSuggestion,
    handleCameraRecordingComplete,
    handlePickFromLibrary,
    handlePublish,
    handleSaveDraftManually,
    importState,
    editState,
    isPending,
    isPublishing,
    isPreviewMuted,
    orientationMessage,
    publishProgressLabel,
    previewThumbnailUri,
    selectedAsset,
    selectedAssetType,
    selectedDuration,
    setCaption,
    setSelectedDuration,
    setTitle,
    setSeriesSelection,
    setVisibility,
    stage,
    thumbnailUri,
    timelineFrames,
    title,
    toggleEditorPlaying,
    togglePreviewMuted,
    pulseHaptic,
    availableDraft,
    pendingPublishOperation,
    videoDurationSeconds,
    videoPlaybackPosition,
    visibility,
    seriesSelection,
  }
}

export type ReelCreatorController = ReturnType<typeof useReelCreator>
