const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

const root = path.resolve(__dirname, '..')
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8')

const reelsViewer = read('src/components/reels/ReelsViewer.tsx')
const reelFeedItem = read('src/components/reels/ReelFeedItem.tsx')
const reelShareSheet = read('src/components/reels/ReelShareSheet.tsx')
const reelCreatorSharedUi = read('src/components/reels/create/shared-ui.tsx')
const captureStage = read('src/components/reels/create/capture-stage.tsx')
const reelActionsMenu = read('src/components/reels/ReelActionsMenu.tsx')
const reelPlaybackOptionsSheet = read('src/components/reels/ReelPlaybackOptionsSheet.tsx')
const reelPlaybackPreferences = read('src/lib/reelPlaybackPreferences.ts')
const reelVideo = read('src/components/reels/ReelVideo.tsx')
const reelTypes = read('src/types/reel.types.ts')

test('reels viewer keeps immersive pager, refresh, offline, and recommendation boundaries', () => {
  assert.match(reelsViewer, /<PagerView/)
  assert.doesNotMatch(reelsViewer, /<FlashList/)
  assert.match(reelsViewer, /orientation="vertical"/)
  assert.match(reelsViewer, /offscreenPageLimit=\{2\}/)
  assert.match(reelsViewer, /scrollEnabled=\{!isTimelineInteracting && !disablePagerSwipe\}/)
  assert.match(reelsViewer, /Gesture\.Pan\(\)/)
  assert.match(reelsViewer, /scheduleOnRN\(handleRefresh\)/)
  assert.match(reelsViewer, /<ReelOfflineSkeleton/)
  assert.match(reelsViewer, /useRecommendedReelsFeed/)
  assert.match(reelsViewer, /refreshWithNewSession\(\)/)
})

test('reels viewer keeps the original text tabs and capture controls', () => {
  assert.match(reelsViewer, /headerHorizontalPadding/)
  assert.match(reelsViewer, /headerSlotStyle/)
  assert.match(reelsViewer, /isCompactHeader \? 8 : 28/)
  assert.match(reelsViewer, /minWidth: isCompactHeader \? 56 : 62/)
  assert.match(reelsViewer, /accessibilityRole="tab"/)
  assert.match(reelsViewer, /accessibilityState=\{\{ selected: isSelected \}\}/)
  assert.match(reelsViewer, /disabled=\{isManualRefreshing \|\| isSwitchingFeedTab\}/)
  assert.match(
    reelsViewer,
    /isSelected\s+\? 'font-bold text-white'\s+: 'font-semibold text-white\/85'/,
  )
  assert.match(reelsViewer, /isSelected \? 'w-6 bg-brand' : 'w-0 bg-transparent'/)
  assert.match(reelsViewer, /<Ionicons name="add" size=\{28\} color=\{colors\.text\.inverse\}/)
  assert.match(reelsViewer, /accessibilityLabel="Create reel"/)
  assert.match(reelsViewer, /enabled: shouldLoadPublicFeed && shouldShowFriendsTab/)
  assert.match(reelCreatorSharedUi, /active \? 'bg-white' : 'bg-white\/10'/)
  assert.match(
    reelCreatorSharedUi,
    /color: active \? (?:fixedColors|colors)\.media\.surface : 'rgba\(255,255,255,0\.86\)'/,
  )
  assert.match(reelCreatorSharedUi, /'bg-white\/10'/)
  assert.match(
    reelCreatorSharedUi,
    /h-12 min-w-12 items-center justify-center rounded-full border px-3\.5/,
  )
  assert.match(reelCreatorSharedUi, /accessibilityRole=\{accessibilityRole\}/)
  assert.match(reelCreatorSharedUi, /accessibilityState=\{accessibilityState\}/)
  assert.match(reelCreatorSharedUi, /hitSlop=\{3\}/)
  assert.match(captureStage, /recordOuterSize = Math\.round\(104 \* controlScale\)/)
  assert.match(captureStage, /width: recordOuterSize, height: recordOuterSize/)
  assert.doesNotMatch(captureStage, /h-\[104px\] w-\[104px\][^\n]*border/)
})

test('the reel camera waits for an in-progress call instead of fighting it for the camera', () => {
  // Opening the reel camera during a call made both contend for the device and stutter.
  assert.match(captureStage, /useCallStore\(/)
  assert.match(captureStage, /const canShowCamera = hasCameraAccess && !cameraError && !isCallInProgress/)
  assert.match(captureStage, /\) : canShowCamera \? \(\s*<CameraView/)
  assert.match(captureStage, /if \(isCallInProgress\) \{\s*Alert\.alert\(/)
})

test('reel video viewport ends above the docked rail and headers respect the safe area', () => {
  assert.match(
    reelsViewer,
    /const videoViewportHeight = Math\.max\(0, viewportHeight - Math\.max\(0, bottomContentInset\)\)/,
  )
  assert.match(reelsViewer, /<View style=\{\{ height: videoViewportHeight \}\}>/)
  assert.match(reelsViewer, /height=\{videoViewportHeight\}/)
  assert.match(reelsViewer, /bottomContentInset=\{0\}/)
  assert.match(reelsViewer, /paddingTop: insets\.top,/)
  assert.doesNotMatch(reelsViewer, /height: insets\.top \+ 144/)
  assert.doesNotMatch(reelsViewer, /max-w-full rounded-full bg-white\/18 px-4 py-2/)
})

test('reels viewer states follow the dark glass icon, heading, copy, and CTA hierarchy', () => {
  assert.match(reelsViewer, /ActivityIndicator color=\{colors\.brand\.secondary\}/)
  assert.match(reelsViewer, /Loading reels/)
  assert.match(reelsViewer, /Feed unavailable/)
  assert.match(reelsViewer, /rounded-\[32px\] border border-white\/14 bg-black\/52/)
  assert.match(reelsViewer, /Try loading reels again/)
  assert.match(reelsViewer, /text-white\/70/)
})

test('reel feed item keeps playback and scrub contracts while making metadata readable', () => {
  assert.match(reelFeedItem, /Gesture\.Pan\(\)/)
  assert.match(reelFeedItem, /scheduleOnRN\(beginScrub/)
  assert.match(reelFeedItem, /scheduleOnRN\(updateScrub/)
  assert.match(reelFeedItem, /scheduleOnRN\(finishScrub/)
  assert.match(reelFeedItem, /SCRUBBER_TOUCH_ZONE_HEIGHT = 48/)
  assert.match(reelFeedItem, /SCRUBBER_EDGE_GUTTER = 24/)
  assert.match(reelFeedItem, /className="absolute inset-x-0 z-20"/)
  assert.match(reelFeedItem, /mapScrubTouchX\(event\.x, scrubberWidth\)/)
  assert.match(reelFeedItem, /activeOffsetX\(\[-8, 8\]\)/)
  assert.match(reelFeedItem, /failOffsetY\(\[-16, 16\]\)/)
  assert.doesNotMatch(reelFeedItem, /activateAfterLongPress\(120\)/)
  assert.match(reelFeedItem, /<ReelShareSheet/)
  assert.match(reelShareSheet, /<BottomSheetModal/)
  assert.match(reelShareSheet, /<BottomSheetScrollView/)
  assert.match(reelShareSheet, /maxDynamicContentSize=\{Math\.min\(windowHeight \* 0\.82, 720\)\}/)
  assert.match(reelShareSheet, /onDismiss=\{handleDismiss\}/)
  assert.doesNotMatch(reelShareSheet, /<Modal/)
  assert.match(reelFeedItem, /<DeleteReelModal/)
  assert.match(reelFeedItem, /flex-row items-end/)
  assert.match(reelFeedItem, /min-w-0 flex-1 pr-3/)
  assert.match(reelFeedItem, /mb-4 h-11 w-11 items-center justify-center/)
  // Compact caption: one truncated line, with "more" opening the details + comments sheet.
  assert.match(reelFeedItem, /className="min-w-0 shrink text-sm2 text-white"/)
  assert.match(reelFeedItem, /numberOfLines=\{canOpenDetails \? 1 : 2\}/)
  assert.match(reelFeedItem, /accessibilityLabel="Show reel details and comments"/)
  assert.match(reelFeedItem, /onPress=\{comments\.open\}/)
  assert.doesNotMatch(reelFeedItem, /isCaptionExpanded/)
  assert.match(
    reelFeedItem,
    /const authorUsernameLine = authorHandle \? `@\$\{authorHandle\}` : authorNameLine/,
  )
  assert.match(reelFeedItem, /text-sm2 font-semibold text-white/)
  assert.match(reelFeedItem, /h-8 w-8 items-center justify-center rounded-full bg-\[#2F6FED\]/)
  assert.match(reelFeedItem, /text-\[#FFB18E\]/)
  assert.match(reelFeedItem, /accessibilityLabel="Share reel"/)
  assert.match(reelFeedItem, /accessibilityLabel="More reel actions"/)
  assert.match(
    reelFeedItem,
    /<Ionicons name="paper-plane-outline" size=\{26\} color=\{colors\.text\.inverse\}/,
  )
  assert.match(
    reelFeedItem,
    /<Ionicons name="ellipsis-horizontal" size=\{22\} color=\{colors\.text\.inverse\}/,
  )
  assert.doesNotMatch(
    reelFeedItem,
    /accessibilityLabel="Share reel"[\s\S]{0,220}rounded-full border/,
  )
  assert.doesNotMatch(
    reelFeedItem,
    /accessibilityLabel="More reel actions"[\s\S]{0,220}rounded-full border/,
  )
})

test('active reels fetch timed transcript detail and render synchronized captions', () => {
  assert.match(reelTypes, /export interface ReelTranscriptSegment/)
  assert.match(reelTypes, /transcriptSegments\?: ReelTranscriptSegment\[\]/)
  assert.match(reelFeedItem, /\(isActive && liveTranscriptionEnabled && !clearDisplay\)/)
  assert.match(reelFeedItem, /const TRANSCRIPT_WORDS_PER_CUE = 6/)
  assert.match(reelFeedItem, /const TRANSCRIPT_SILENCE_HIDE_SECONDS = 0\.18/)
  assert.match(reelFeedItem, /const TRANSCRIPT_PHRASE_GAP_SECONDS = 0\.35/)
  assert.match(reelFeedItem, /const getTimedTranscriptWords =/)
  assert.match(
    reelFeedItem,
    /words\[chunkEnd \+ 1\]\.start - words\[chunkEnd\]\.end <= TRANSCRIPT_PHRASE_GAP_SECONDS/,
  )
  assert.match(reelFeedItem, /position >= cueStartTime && position < cueHideTime/)
  assert.match(reelFeedItem, /self-start/)
  assert.match(reelFeedItem, /text-left/)
  assert.doesNotMatch(reelFeedItem, /styles\.transcriptOverlay[\s\S]{0,120}self-center/)
  assert.doesNotMatch(reelFeedItem, /styles\.transcriptOverlay[\s\S]{0,120}text-center/)
  assert.match(reelFeedItem, /getActiveTranscriptText\(\s*reelDetail\?\.transcriptSegments/)
  assert.match(reelFeedItem, /liveTranscriptionEnabled \? 0\.2 : 0\.5/)
  assert.doesNotMatch(
    reelFeedItem.match(/styles\.transcriptOverlay[\s\S]*?\{activeTranscriptText\}/)?.[0] ?? '',
    /numberOfLines|ellipsizeMode/,
  )
  assert.doesNotMatch(reelFeedItem, /segment\.start - 0\.08/)
  assert.doesNotMatch(reelFeedItem, /segment\.end \+ 0\.12/)
  assert.match(
    reelFeedItem,
    /\{captionsVisible && \(activeTranscriptText \|\| isTranslatingCaptions\) \? \(/,
  )
  assert.match(reelFeedItem, /styles\.transcriptOverlay/)
  // The subtitle is laid out in the author column, never positioned from measured heights.
  assert.doesNotMatch(reelFeedItem, /transcriptOverlayBottom|metadataCopyHeight/)
  assert.match(
    reelFeedItem,
    /className="min-w-0 flex-1 pr-3">[\s\S]{0,400}captionsVisible && \(activeTranscriptText \|\| isTranslatingCaptions\)/,
  )
  assert.match(reelFeedItem, /\{activeTranscriptText\}/)
})

test('long press opens gorhom playback options without stealing the scrubber gesture', () => {
  assert.match(reelFeedItem, /Gesture\.LongPress\(\)/)
  assert.match(reelFeedItem, /\.minDuration\(450\)/)
  assert.match(reelFeedItem, /\.maxDistance\(28\)/)
  assert.match(reelFeedItem, /scheduleOnRN\(handlePlaybackSurfaceHold, event\.x\)/)
  assert.match(reelFeedItem, /handleOpenPlaybackOptions\(\)/)
  assert.match(reelFeedItem, /playbackOptionsSheetRef\.current\?\.present\(\)/)
  assert.match(reelFeedItem, /\.activeOffsetX\(\[-8, 8\]\)/)
  assert.match(reelFeedItem, /\.failOffsetY\(\[-16, 16\]\)/)
  assert.match(reelPlaybackOptionsSheet, /@gorhom\/bottom-sheet/)
  assert.match(reelPlaybackOptionsSheet, /<BottomSheetModal/)
  assert.match(reelPlaybackOptionsSheet, /enableDynamicSizing/)
  assert.match(reelPlaybackOptionsSheet, />Playback</)
  assert.match(reelPlaybackOptionsSheet, /accessibilityLabel="Live transcription"/)
  assert.match(reelPlaybackOptionsSheet, /accessibilityLabel="Clear display"/)
  assert.match(reelPlaybackOptionsSheet, /Playback speed/)
  assert.doesNotMatch(reelPlaybackOptionsSheet, /colors\.call\./)
  assert.match(reelPlaybackOptionsSheet, /bg-brand-soft/)
  assert.match(reelPlaybackOptionsSheet, /bg-brand'/)
})

test('playback long press keeps one stable surface across pause and tab focus changes', () => {
  assert.match(
    reelFeedItem,
    /\{playbackState\.isPlayable && !hasPlaybackError \? \(\s*<GestureDetector gesture=\{playbackSurfaceGesture\}>/,
  )
  assert.match(
    reelFeedItem,
    /\.enabled\(\s*!clearDisplay && !isCommentsOpen && playbackState\.isPlayable && !hasPlaybackError,?\s*\)/,
  )
  assert.match(reelFeedItem, /pointerEvents=\{isActive && !isCommentsOpen \? 'auto' : 'none'\}/)
  assert.doesNotMatch(reelFeedItem, /Gesture\.LongPress\(\)[\s\S]{0,180}\.enabled\(isActive/)
  assert.match(reelFeedItem, /Gesture\.Tap\(\)/)
  assert.match(reelFeedItem, /Gesture\.Exclusive\(playbackLongPressGesture, playbackTapGesture\)/)
  assert.match(reelFeedItem, /setIsPausedByUser\(!isPausedByUserRef\.current\)/)
  assert.match(reelFeedItem, /\{showPausedControls && !clearDisplay \? \(/)
  assert.doesNotMatch(reelFeedItem, /<Pressable/)
  assert.doesNotMatch(reelFeedItem, /didLongPressPlaybackSurfaceRef/)
  assert.doesNotMatch(reelFeedItem, /showPausedControls && clearDisplay \? \(/)
  assert.doesNotMatch(reelsViewer, /Gesture\.Pan\(\)[\s\S]{0,220}\.enabled\([\s\S]{0,160}isFocused/)
})

test('transcription uses a direct row action without a native switch animation', () => {
  assert.doesNotMatch(reelPlaybackOptionsSheet, /<Switch/)
  assert.doesNotMatch(reelPlaybackOptionsSheet, /setTimeout/)
  assert.match(
    reelPlaybackOptionsSheet,
    /accessibilityState=\{\{ selected: transcriptionEnabled \}\}/,
  )
  assert.match(
    reelPlaybackOptionsSheet,
    /onPress=\{\(\) => onTranscriptionChange\(!transcriptionEnabled\)\}/,
  )
  assert.match(reelPlaybackOptionsSheet, /Captions are on · tap to turn off/)
  assert.match(reelPlaybackOptionsSheet, /Captions are off · tap to turn on/)
  assert.match(reelsViewer, /liveTranscriptionEnabled=\{isActiveItem && liveTranscriptionEnabled\}/)
})

test('clear display hides reel chrome and the next video tap restores it without pausing', () => {
  assert.match(reelsViewer, /const \[clearDisplay, setClearDisplay\] = useState\(false\)/)
  assert.match(reelsViewer, /pointerEvents=\{isHeaderHidden \? 'none' : 'box-none'\}/)
  assert.match(reelsViewer, /const isHeaderHidden =\s*clearDisplay \|\|/)
  assert.match(reelsViewer, /headerOpacity\.value = withTiming\(isHeaderHidden \? 0 : 1/)
  assert.match(reelFeedItem, /\{!clearDisplay \? \(\s*<Animated\.View[^>]*>\s*<LinearGradient/)
  assert.match(reelFeedItem, /pointerEvents=\{clearDisplay \? 'none' : 'box-none'\}/)
  // The animated comments overlay style always sets opacity and overrides a static one on the same view, so the
  // hide has to sit on a plain child View.
  assert.match(
    reelFeedItem,
    /<View\s+className="px-4"\s+style=\{clearDisplay \? \{ opacity: 0 \} : undefined\}/,
  )
  assert.doesNotMatch(reelFeedItem, /comments\.overlayStyle,\s*clearDisplay/)
  assert.match(reelFeedItem, /comments\.overlayStyle/)
  assert.match(reelFeedItem, /if \(clearDisplay\) \{\s*onRestoreDisplay\(\)\s*return/)
})

test('transcription and playback speed preferences persist and speed applies without replacing video source', () => {
  assert.match(reelPlaybackPreferences, /reel-live-transcription-enabled/)
  assert.match(reelPlaybackPreferences, /reel-playback-speed/)
  assert.match(reelPlaybackPreferences, /\[0\.5, 1, 1\.5, 2\] as const/)
  assert.match(reelFeedItem, /playbackRate=\{effectivePlaybackRate\}/)
  assert.match(reelVideo, /videoPlayer\.playbackRate = playbackRate/)
  assert.match(reelVideo, /player\.playbackRate = playbackRate/)
  assert.match(reelVideo, /setRateAsync\(playbackRate, true\)/)
  assert.match(reelVideo, /rate=\{playbackRate\}/)
})

test('reel actions reuse the shared animated action sheet without changing edit/delete callbacks', () => {
  assert.match(
    reelActionsMenu,
    /import \{ AnimatedActionSheet \} from '\.\.\/common\/AnimatedActionSheet'/,
  )
  assert.match(reelActionsMenu, /<AnimatedActionSheet/)
  assert.match(reelActionsMenu, /onPress=\{\(\) => close\(onEdit\)\}/)
  assert.match(reelActionsMenu, /onPress=\{\(\) => close\(onDelete\)\}/)
  assert.doesNotMatch(reelActionsMenu, /<Modal/)
  assert.doesNotMatch(reelActionsMenu, /useSharedValue/)
})

test('comments sheet opens through an imperative handle so reopening cannot desync', () => {
  const sheet = read('src/components/reels/ReelCommentsSheet.tsx')
  const hook = read('src/components/reels/useReelCommentsSheet.ts')
  assert.match(sheet, /useImperativeHandle\(/)
  assert.match(sheet, /onDismiss=\{\(\) => onOpenChange\(false\)\}/)
  assert.doesNotMatch(sheet, /presented\.current/)
  assert.doesNotMatch(sheet, /visible: boolean/)
  assert.match(hook, /const open = useCallback\(\(\) => sheetRef\.current\?\.present\(\)/)
  assert.match(hook, /if \(isOpenRef\.current\) sheetRef\.current\?\.dismiss\(\)/)
  assert.match(reelFeedItem, /useReelCommentsSheet\(\{/)
  assert.doesNotMatch(reelFeedItem, /setShowCommentsSheet/)
})
