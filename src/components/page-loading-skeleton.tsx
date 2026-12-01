import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { APP_CONTENT_MAX_WIDTH } from '../lib/responsive-layout';

type SkeletonVariant = 'parcel' | 'profile' | 'search';

type PageLoadingSkeletonProps = {
  isDark: boolean;
  variant?: SkeletonVariant;
  count?: number;
  inline?: boolean;
};

export function PageLoadingSkeleton({
  isDark,
  variant = 'parcel',
  count = 3,
  inline = false,
}: PageLoadingSkeletonProps) {
  const shimmer = useSharedValue(0.35);
  const shimmerStyle = useAnimatedStyle(() => ({ opacity: shimmer.value }));
  const surface = isDark ? '#2b2b2b' : '#ffffff';
  const placeholder = isDark ? '#414141' : '#e6e6e6';

  useEffect(() => () => cancelAnimation(shimmer), [shimmer]);

  const startShimmer = () => {
    // Reanimated shared values need a direct assignment to start UI-thread animations.
    // eslint-disable-next-line react-hooks/immutability
    shimmer.value = withRepeat(withTiming(0.72, { duration: 1100 }), -1, true);
  };

  const block = (width: number | `${number}%`, height: number) => (
    <Animated.View
      style={[{ width, height, backgroundColor: placeholder }, shimmerStyle]}
    />
  );

  const renderParcel = (key: number) => (
    <View key={key} style={[styles.card, { backgroundColor: surface, borderColor: isDark ? '#4a4a4a' : '#d6d6d6' }]}>
      {block(72, 92)}
      <View style={styles.parcelBody}>
        <View style={styles.row}>
          {block('46%', 12)}
          {block('28%', 12)}
        </View>
        <View style={styles.row}>
          {block('40%', 10)}
          {block(12, 10)}
          {block('42%', 10)}
        </View>
        {block('66%', 10)}
        {block('92%', 10)}
        <View style={styles.row}>
          {block('28%', 10)}
          {block('28%', 10)}
          {block('28%', 10)}
        </View>
        {block('100%', 30)}
      </View>
    </View>
  );

  const renderInline = (key: number) => (
    <View key={key} style={styles.inlineRow}>
      <View style={styles.inlineText}>
        {block('72%', 12)}
        {block('48%', 10)}
      </View>
    </View>
  );

  return (
    <View
      onLayout={startShimmer}
      style={inline ? styles.inlineContainer : styles.listContainer}
    >
      {Array.from({ length: count }, (_, index) =>
        variant === 'parcel'
          ? renderParcel(index)
          : renderInline(index)
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  listContainer: {
    flex: 1,
    width: '100%',
    maxWidth: APP_CONTENT_MAX_WIDTH,
    alignSelf: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingTop: 14,
  },
  inlineContainer: {
    width: '100%',
    gap: 8,
  },
  card: {
    width: '100%',
    flexDirection: 'row',
    gap: 12,
    padding: 12,
    borderWidth: 1,
    borderRadius: 2,
  },
  parcelBody: {
    flex: 1,
    gap: 9,
    justifyContent: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  inlineRow: {
    minHeight: 34,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 2,
  },
  inlineText: {
    flex: 1,
    gap: 6,
  },
});
