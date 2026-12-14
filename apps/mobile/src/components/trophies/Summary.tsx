import { SvgXml } from 'react-native-svg';
import { Badge } from './Badge';
import { TIERS_RAREST_FIRST } from '@trackt/client';
import type { TrophyCabinet } from '@trackt/shared';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';
import { color, space, surface } from '../../theme/tokens';
import { font, displayLine } from '../../theme/typography';
import { GlassCard } from '../GlassCard';
import { PrismText } from '../PrismText';
import { useTrophyCopy } from './copy';
import { TierChip } from './TierChip';

const valley = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 80" shape-rendering="crispEdges">
  <defs>
    <linearGradient id="sky" x2="0" y2="1">
      <stop stop-color="#261d49"/><stop offset=".39" stop-color="#7e417d"/><stop offset=".62" stop-color="#f27f97"/><stop offset=".79" stop-color="#ffbf7e"/><stop offset="1" stop-color="#ffa390"/>
    </linearGradient>
    <radialGradient id="light"><stop stop-color="#ffd993"/><stop offset="1" stop-color="#ff9271" stop-opacity="0"/></radialGradient>
    <path id="pine" d="M0 0h1v3h1v2h1v1h-1v2h2v1h-1v2h2v2h-4v3h-1v-3h-4v-2h2v-2h-1v-1h2v-2h-1v-1h1v-2h1z"/>
    <path id="star" d="M0 0h1v2h2v1h-2v2h-1v-2h-2v-1h2z"/>
  </defs>
  <path fill="url(#sky)" d="M0 0h240v80H0z"/>
  <ellipse cx="166" cy="48" rx="68" ry="48" fill="url(#light)"/>
  <path fill="#fff2b6" opacity=".85" d="M151 44v-6h2v-4h3v-3h4v-2h12v2h4v3h3v4h2v6zm0 1h30v3h-30zm1 5h28v2h-28zm3 4h22v1h-22z"/>
  <g fill="#ffc0be" opacity=".58">
    <path d="M80 34h17v-2h6v-2h9v2h6v2h10v1H80zM104 39h35v1h-35zM181 30h12v-2h4v-2h10v1h4v2h11v2h-41zM192 33h30v1h-30zM129 45h28v1h-28zM174 41h31v1h-31z"/>
  </g>
  <g fill="#ffefc2"><use href="#star" x="125" y="12"/><use href="#star" x="198" y="16"/><use href="#star" x="134" y="32"/><use href="#star" x="188" y="37"/>
    <path d="M101 18h1v1h-1zM112 6h1v1h-1zM141 21h1v1h-1zM160 6h1v1h-1zM178 10h1v1h-1zM215 7h1v1h-1zM209 21h1v1h-1zM190 6h1v1h-1zM222 17h1v1h-1zM133 8h1v1h-1z"/>
  </g>
  <path fill="#a65481" d="M0 29h90v6h6v3h8v4h9v3h6v4h6v-3h5v-2h4v-2h4v3h4v3h5v4h8v2h21v-2h9v-3h6v-3h4v-3h5v-2h6v3h5v3h14v-7h15v40H0z"/>
  <path fill="#653b72" d="M0 36h103v6h6v4h5v3h5v3h9v2h9v3h11v-2h4v-1h27v4h12v-3h5v-3h7v-4h5v-4h5v-4h3v-3h4v-3h20v46H0z"/>
  <path fill="#382554" d="M0 49h104v2h5v3h9v4h9v3h7v3h51v-3h9v-3h12v-4h4v-3h6v-3h6v-4h18v36H0z"/>
  <g fill="#221932">
    <use href="#pine" x="120" y="50"/><use href="#pine" x="129" y="56"/><use href="#pine" x="201" y="50"/><use href="#pine" x="210" y="46"/><use href="#pine" x="218" y="40"/><use href="#pine" transform="translate(233 24) scale(2)"/>
    <path d="M0 54h115v7h10v4h9v3h15v-7h5v-4h23v4h6v4h13v-3h11v-6h8v-4h10v-4h15v32H0z"/>
  </g>
  <path fill="#171421" d="M0 66h130v6h9v-3h7v-4h6v-6h28v5h5v4h12v3h12v-5h10v-5h15v-6h6v25H0z"/>
  <path fill="#e58aaa" d="M150 58h31v2h-31zM145 64h7v2h-7zM180 63h6v2h-6zM137 69h6v1h-6zM191 68h5v1h-5z"/>
  <path fill="#754277" d="M150 60h31v2h-6v2h-2v-2h-14v1h-4v3h-3v-4h-2zM155 68h2v3h-2zM180 65h5v2h-5zM176 68h3v4h-3z"/>
</svg>`;

/** Points and standing over the tier mix, as little prism caps. */
export function TrophySummary({ cabinet }: { cabinet: TrophyCabinet }) {
  const { t } = useTranslation();
  const copy = useTrophyCopy();
  return (
    <GlassCard>
      <View style={styles.head}>
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <SvgXml xml={valley} width="100%" height="100%" preserveAspectRatio="xMidYMid slice" />
        </View>
        <View style={styles.cup}>
          <Badge id="cup" size={54} />
        </View>
        <View style={styles.points}>
          <Text style={styles.lab}>{t('trophies.points')}</Text>
          <PrismText style={styles.big}>{copy.number(cabinet.points)}</PrismText>
        </View>
      </View>
      <View style={styles.ranks}>
        <Text style={styles.rank}>
          #{copy.number(cabinet.friendsRank)}{' '}
          <Text style={styles.rankLab}>{t('trophies.rankFriends')}</Text>
        </Text>
        <Text style={styles.rank}>
          {cabinet.globalMonthRank ? `#${copy.number(cabinet.globalMonthRank)}` : '—'}{' '}
          <Text style={styles.rankLab}>{t('trophies.rankGlobalMonth')}</Text>
        </Text>
      </View>
      <View style={styles.mix}>
        {TIERS_RAREST_FIRST.map((tier, i) => (
          <View key={tier} style={[styles.cell, i > 0 ? styles.ruled : null]}>
            <TierChip tier={tier} width={16} />
            <Text style={styles.n}>{cabinet.tiers[tier]}</Text>
            <Text style={styles.cellLab}>{copy.tier(tier)}</Text>
          </View>
        ))}
      </View>
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  cup: { position: 'absolute', left: '61%' },
  head: {
    aspectRatio: 3,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.lg,
    paddingTop: space.lg,
    paddingBottom: 14,
  },
  points: { gap: 4, padding: space.sm, borderRadius: 10, backgroundColor: '#171421b3' },
  lab: { fontFamily: font.label, fontSize: 10, letterSpacing: 1, color: color.fg },
  big: { fontFamily: font.display, fontSize: 34, lineHeight: displayLine(34) },
  ranks: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    padding: space.md,
    flexWrap: 'wrap',
    gap: 6,
  },
  rank: { fontFamily: font.label, fontSize: 12, letterSpacing: 0.72, color: color.fg },
  rankLab: { color: color.dim },
  mix: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: surface.divider },
  cell: { flex: 1, alignItems: 'center', gap: 6, paddingVertical: space.md },
  ruled: { borderLeftWidth: 1, borderLeftColor: surface.divider },
  n: { fontFamily: font.display, fontSize: 20, lineHeight: displayLine(20), color: color.fg },
  cellLab: { fontFamily: font.label, fontSize: 10, letterSpacing: 0.8, color: color.dim },
});
