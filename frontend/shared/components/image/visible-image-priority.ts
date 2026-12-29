export {
    hasActiveForegroundImageLoads as hasActiveVisibleImageLoads,
    onForegroundImageLoadsIdle as onVisibleImageLoadsIdle,
    resetImageSchedulerForTest as resetVisibleImageLoadsForTest,
    trackForegroundImageLoad as trackVisibleImageLoad,
} from './image-scheduler';
