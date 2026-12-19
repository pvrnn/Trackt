import { Link } from '@tanstack/react-router';
import { ArrowRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useImportMatches, useImportSources } from '@trackt/client';
import { BrandTile, sourceBrand } from '../ui/BrandLogo';
import { InlineIcon } from '../ui/InlineIcon';

/**
 * Home's one slim line under the up-next rail when an import left titles
 * waiting (docs/design/Home.dc.html): never a card that competes with the rail.
 */
export function ImportNudge() {
  const { t } = useTranslation();
  const { data: matches } = useImportMatches();
  const { data: sources } = useImportSources();
  const count = matches?.length ?? 0;
  if (count === 0) return null;

  const bySource = new Set(matches!.map((match) => match.source));
  const only = bySource.size === 1 ? [...bySource][0]! : null;
  const brand = only ? sourceBrand(only) : null;
  const label = only
    ? (sources?.sources.find((source) => source.id === only)?.label ?? only)
    : null;

  return (
    <Link
      to="/import/matches"
      className="-my-6 flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl bg-pink/12 px-4 py-1.5 font-label text-xs font-bold tracking-[0.08em] text-fg uppercase shadow-[inset_0_0_0_1px_rgb(217_107_176/0.55)] transition hover:bg-pink/20"
    >
      {brand && <BrandTile brand={brand} className="size-[22px] rounded-md" />}
      <span>
        <span className="text-pink-ink">{t('home.importNudge.titles', { count })}</span>
        {label
          ? t('home.importNudge.source', { count, source: label })
          : t('home.importNudge.all', { count })}
      </span>
      <span className="ml-auto inline-flex items-center gap-1.5 whitespace-nowrap text-pink-ink">
        {t('home.importNudge.resolve')}
        <InlineIcon icon={ArrowRight} />
      </span>
    </Link>
  );
}
