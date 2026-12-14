import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import type {
  GestureResponderEvent,
  HostInstance,
  LayoutChangeEvent,
  LayoutRectangle,
  ScrollViewInstance,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { duration } from '../lib/motion';
import { Icon, type IconName } from './Icon';
import {
  color,
  layout,
  nativeSurface,
  radius,
  smooth,
  space,
  stroke,
  surface,
  text,
} from '../theme/tokens';
import { font, type } from '../theme/typography';

/** One row of a filter menu: what it is called, and what it would show. */
export interface MenuRow {
  key: string;
  label: string;
  count?: string | undefined;
  selected: boolean;
}

/** One pill and the menu behind it. */
export interface Filter {
  key: string;
  icon: IconName;
  /** What the control says when it is closed — the selection, not the axis. */
  label: string;
  /** The axis's own name, shown above the value in the `columns` layout. */
  caption?: string;
  rows: MenuRow[];
  /** `row` fills the selected row; `mark` leaves it to the label and check. */
  highlight?: 'row' | 'mark';
  /** A multi-select menu stays open while rows are picked. */
  stayOpen?: boolean;
  /** Inert but still present, so the axis does not vanish and reflow the row. */
  disabled?: boolean;
  onSelect: (key: string) => void;
  /** Runs when this menu closes — where a drafted selection commits. */
  onClose?: (() => void) | undefined;
}

/**
 * A row of glass controls, each opening a menu of its options.
 *
 * `pills` is content-width with an icon, and wraps. `columns` divides the line
 * into equal cells naming their axis above their value: three pills do not fit
 * one line, and the caption is what lets three values be short enough that they
 * do. `slab` is `columns` without the boxes, caption beside value, for a row
 * inside a host's own glass panel; it brings no gutter of its own.
 */
export function FilterBar({
  filters,
  summary,
  variant = 'pills',
}: {
  filters: Filter[];
  summary?: string | undefined;
  variant?: Variant;
}) {
  // One menu at a time: they are all anchored to the same row.
  const [open, setOpen] = useState<string | null>(null);
  const [anchor, setAnchor] = useState<Anchor>({ top: 0, left: 0, width: 0 });
  const row = useRef<HostInstance>(null);
  // The row's window rect and each pill's layout inside it. An open menu's
  // modal covers the row, so a tap meant for another pill arrives at the
  // backdrop; these are what let it be routed to the pill under the finger
  // instead of only dismissing.
  const rowRect = useRef<LayoutRectangle | null>(null);
  const pillRects = useRef<Record<string, LayoutRectangle>>({});

  const close = () => {
    const current = filters.find((filter) => filter.key === open);
    current?.onClose?.();
    setOpen(null);
  };

  /** Menus hang off the pill row, so the row is measured in window space. */
  const openMenu = (key: string) => {
    row.current?.measureInWindow((x, y, width, height) => {
      rowRect.current = { x, y, width, height };
      setAnchor({ top: y + height + space.xs, left: x, width });
      setOpen(key);
    });
  };

  /**
   * A backdrop tap on another pill switches straight to its menu. Without this
   * the modal eats the tap: the first one closes the open menu and the second
   * opens the next, which reads as a dead control. Tapping the open pill still
   * closes it, and anything else is a plain dismiss.
   */
  const pressBackdrop = (event: GestureResponderEvent) => {
    const { pageX, pageY } = event.nativeEvent;
    const rail = rowRect.current;
    const hit = rail
      ? filters.find((filter) => {
          const pill = pillRects.current[filter.key];
          if (!pill) return false;
          return (
            pageX >= rail.x + pill.x &&
            pageX <= rail.x + pill.x + pill.width &&
            pageY >= rail.y + pill.y &&
            pageY <= rail.y + pill.y + pill.height
          );
        })
      : undefined;
    if (hit && hit.key !== open) {
      filters.find((filter) => filter.key === open)?.onClose?.();
      openMenu(hit.key);
      return;
    }
    close();
  };

  return (
    <View style={variant === 'slab' ? null : styles.filter}>
      <View
        ref={row}
        style={
          variant === 'slab'
            ? styles.filterSlab
            : variant === 'columns'
              ? styles.filterColumns
              : styles.filterRow
        }
      >
        {filters.map((filter, index) => (
          <FilterPill
            key={filter.key}
            first={index === 0}
            icon={filter.icon}
            label={filter.label}
            caption={filter.caption}
            variant={variant}
            open={open === filter.key}
            disabled={filter.disabled ?? false}
            onLayout={(event) => {
              pillRects.current[filter.key] = event.nativeEvent.layout;
            }}
            onPress={() => (open === filter.key ? close() : openMenu(filter.key))}
          />
        ))}
        {summary ? (
          <Text numberOfLines={1} style={[styles.summary, styles.summaryEnd]}>
            {summary.toUpperCase()}
          </Text>
        ) : null}
      </View>
      {filters.map((filter) => (
        <FilterMenu
          key={filter.key}
          open={open === filter.key}
          anchor={anchor}
          rows={filter.rows}
          highlight={filter.highlight ?? 'row'}
          onSelect={(key) => {
            filter.onSelect(key);
            if (!filter.stayOpen) setOpen(null);
          }}
          onBackdropPress={pressBackdrop}
          onClose={close}
        />
      ))}
    </View>
  );
}

type Variant = 'pills' | 'columns' | 'slab';

/** Where a menu hangs: window coordinates of the row it belongs to. */
interface Anchor {
  top: number;
  left: number;
  width: number;
}

/**
 * The open/closed animation the pill and its menu share. `mounted` lags `open`
 * so the exit animation plays before `Modal` unmounts the panel. `commit`, not
 * `micro`: §07 files a panel presenting and dismissing with a sheet.
 */
function useDisclosure(open: boolean) {
  const progress = useSharedValue(0);
  const [mounted, setMounted] = useState(open);
  const [was, setWas] = useState(open);
  const latest = useRef(open);

  // Adjusted during render rather than in an effect: the menu has to exist on
  // the frame it starts opening, and an effect would mount it one frame late.
  if (open !== was) {
    setWas(open);
    if (open) setMounted(true);
  }

  /**
   * Checked here rather than in the worklet that scheduled it: a closing
   * animation finishes and hops to the JS thread, and if the pill was reopened
   * in that gap the worklet's captured `open: false` unmounts a panel that is
   * now open — a menu whose caret rotates and whose body never appears.
   */
  const settle = useCallback(() => {
    if (!latest.current) setMounted(false);
  }, []);

  useEffect(() => {
    latest.current = open;
    progress.value = withTiming(open ? 1 : 0, { duration: duration.commit }, (finished) => {
      if (finished) runOnJS(settle)();
    });
  }, [open, progress, settle]);

  return {
    mounted,
    panelStyle: useAnimatedStyle(() => ({
      opacity: progress.value,
      transform: [{ translateY: (1 - progress.value) * -8 }],
    })),
    caretStyle: useAnimatedStyle(() => ({
      transform: [{ rotate: `${progress.value * 180}deg` }],
    })),
  };
}

/** The 44pt floor is met with `hitSlop` here: the mockup fixes the pill's padding at 8pt. */
function FilterPill({
  icon,
  label,
  caption,
  variant,
  first,
  open,
  disabled,
  onLayout,
  onPress,
}: {
  icon: IconName;
  label: string;
  caption?: string | undefined;
  variant: Variant;
  first: boolean;
  open: boolean;
  disabled: boolean;
  onLayout: (event: LayoutChangeEvent) => void;
  onPress: () => void;
}) {
  const { caretStyle } = useDisclosure(open);
  const ink = disabled ? color.faint : color.muted;

  if (variant === 'slab') {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={caption ? `${caption}: ${label}` : label}
        accessibilityState={{ expanded: open, disabled }}
        disabled={disabled}
        onLayout={onLayout}
        onPress={onPress}
        style={({ pressed }) => [
          styles.slabCell,
          !first && styles.slabCellDivided,
          { opacity: disabled ? 0.4 : pressed ? 0.7 : 1 },
        ]}
      >
        {caption ? (
          <Text numberOfLines={1} style={styles.slabCaption}>
            {caption.toUpperCase()}
          </Text>
        ) : null}
        <Text
          numberOfLines={1}
          style={[styles.slabValue, { color: disabled ? color.faint : color.fg }]}
        >
          {label.toUpperCase()}
        </Text>
        <Animated.View style={caretStyle}>
          <Icon name="caret-down" color={ink} size={10} />
        </Animated.View>
      </Pressable>
    );
  }

  if (variant === 'columns') {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={caption ? `${caption}: ${label}` : label}
        accessibilityState={{ expanded: open, disabled }}
        disabled={disabled}
        onLayout={onLayout}
        onPress={onPress}
        style={({ pressed }) => [
          styles.filterCell,
          open && { borderColor: color.pinkInk },
          { opacity: disabled ? 0.4 : pressed ? 0.7 : 1 },
        ]}
      >
        <View style={styles.columnText}>
          {caption ? (
            <Text numberOfLines={1} style={[type.tabLabel, styles.filterCaption]}>
              {caption.toUpperCase()}
            </Text>
          ) : null}
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            style={[type.cardTitle, { color: open ? color.pinkInk : color.fg }]}
          >
            {label}
          </Text>
        </View>
        <Animated.View style={[styles.caret, caretStyle]}>
          <Icon name="caret-down" color={color.pinkInk} size={16} />
        </Animated.View>
      </Pressable>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open, disabled }}
      disabled={disabled}
      hitSlop={{ top: space.sm, bottom: space.sm }}
      onLayout={onLayout}
      onPress={onPress}
      style={({ pressed }) => [styles.filterPill, { opacity: disabled ? 0.4 : pressed ? 0.7 : 1 }]}
    >
      <Icon name={icon} color={ink} size={13} />
      <Text style={[type.eyebrow, { color: ink }]}>{label.toUpperCase()}</Text>
      <Animated.View style={caretStyle}>
        <Icon name="caret-down" color={ink} size={12} />
      </Animated.View>
    </Pressable>
  );
}

/**
 * In a `Modal` because on Android an absolutely positioned child extending past
 * its parent gets no touches, so tap-away-to-dismiss would never land.
 */
function FilterMenu({
  open,
  anchor,
  rows,
  highlight,
  onSelect,
  onBackdropPress,
  onClose,
}: {
  open: boolean;
  anchor: Anchor;
  rows: MenuRow[];
  highlight: 'row' | 'mark';
  onSelect: (key: string) => void;
  onBackdropPress: (event: GestureResponderEvent) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { height } = useWindowDimensions();
  const { mounted, panelStyle } = useDisclosure(open);
  const list = useRef<ScrollViewInstance>(null);

  // Re-keyed on every open so the fresh ScrollView can scroll the current choice
  // into view: a menu that stays mounted fires `onContentSizeChange` once and
  // never again, and a long menu's selection is rarely near the top. Closing
  // does not re-key, so the exit animation keeps its scroll position.
  const [generation, setGeneration] = useState(0);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setGeneration((value) => value + 1);
  }

  const selected = rows.findIndex((row) => row.selected);
  // A long list cannot run off the bottom of the screen; the panel grows with
  // its rows until this cap and scrolls after it.
  const maxHeight = Math.max(layout.touchTarget * 3, height - anchor.top - space.xxl);

  return (
    <Modal transparent visible={mounted} animationType="none" onRequestClose={onClose}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('common.closeFilter')}
        style={StyleSheet.absoluteFill}
        onPress={onBackdropPress}
      />
      <Animated.View
        style={[
          styles.filterPanel,
          styles.filterMenu,
          { top: anchor.top, left: anchor.left, width: anchor.width },
          panelStyle,
        ]}
      >
        <ScrollView
          key={generation}
          ref={list}
          bounces={false}
          showsVerticalScrollIndicator
          style={{ maxHeight }}
          onContentSizeChange={() => {
            if (selected <= 0) return;
            list.current?.scrollTo({
              y: Math.max(0, (selected - 1) * layout.touchTarget),
              animated: false,
            });
          }}
        >
          {rows.map((row) => (
            <Pressable
              key={row.key}
              accessibilityRole="button"
              accessibilityState={{ selected: row.selected }}
              onPress={() => onSelect(row.key)}
              style={({ pressed }) => [
                styles.filterOption,
                row.selected && highlight === 'row' && styles.filterOptionSelected,
                { opacity: pressed ? 0.7 : 1 },
              ]}
            >
              <Text
                style={[type.eyebrow, styles.filterOptionLabel, row.selected ? text.pink : null]}
              >
                {row.label.toUpperCase()}
              </Text>
              {row.count ? <Text style={styles.summary}>{row.count.toUpperCase()}</Text> : null}
              {row.selected ? <Icon name="check" color={color.pink} size={14} /> : null}
            </Pressable>
          ))}
        </ScrollView>
      </Animated.View>
    </Modal>
  );
}

/** The menu's padding, which its rows' corners are concentric with. */
const MENU_INSET = 6;

const styles = StyleSheet.create({
  filter: {
    paddingHorizontal: layout.gutter,
    gap: space.xs,
  },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  filterColumns: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: space.sm,
  },
  filterSlab: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  slabCell: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 46,
    paddingLeft: space.lg,
    paddingRight: space.md,
  },
  slabCellDivided: {
    borderLeftWidth: stroke,
    borderLeftColor: surface.divider,
  },
  slabCaption: {
    fontFamily: font.label,
    fontSize: 10,
    letterSpacing: 1,
    color: color.dim,
  },
  slabValue: {
    flex: 1,
    fontFamily: font.label,
    fontSize: 12,
    letterSpacing: 0.72,
  },
  /** An equal share of the line, so the row cannot wrap. */
  filterCell: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
    gap: 2,
    minHeight: layout.touchTarget,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    borderRadius: radius.cover,
    ...smooth,
    borderWidth: stroke,
    borderColor: surface.glassBorder,
    backgroundColor: surface.glass,
  },
  filterCaption: {
    color: color.dim,
  },
  columnText: { flex: 1, gap: 3 },
  caret: {
    width: 24,
    height: 24,
    borderRadius: 8,
    backgroundColor: surface.pinkRow,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.sm,
    paddingHorizontal: space.lg,
    borderRadius: radius.pill,
    borderWidth: stroke,
    borderColor: surface.glassBorder,
    backgroundColor: surface.glass,
  },
  /** Space Grotesk 10 / +0.1em, the floor of the scale — counts and totals. */
  summary: {
    fontFamily: font.label,
    fontSize: 10,
    letterSpacing: 1,
    color: color.dim,
  },
  summaryEnd: {
    flexShrink: 1,
    textAlign: 'right',
    // Right of whatever line it lands on, without a spacer that would break the
    // wrap it shares with the pills.
    marginLeft: 'auto',
  },
  filterMenu: {
    position: 'absolute',
    // The sheet fill, not glass: §05, a translucent panel over content is
    // unreadable.
    backgroundColor: nativeSurface.filterPanel,
  },
  filterPanel: {
    gap: 2,
    padding: MENU_INSET,
    borderRadius: radius.cover,
    ...smooth,
    borderWidth: stroke,
    borderColor: surface.glassBorder,
    backgroundColor: surface.glass,
  },
  filterOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: layout.touchTarget,
    paddingHorizontal: space.md,
    borderRadius: radius.cover - stroke - MENU_INSET,
    ...smooth,
  },
  filterOptionSelected: {
    backgroundColor: surface.pinkRow,
  },
  filterOptionLabel: {
    flex: 1,
    color: color.muted,
  },
});
