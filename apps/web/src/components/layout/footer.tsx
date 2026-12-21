import { OSM_ATTRIBUTION_TEXT, OSM_ATTRIBUTION_URL } from '@dokanmela/shared';

export function Footer() {
  return (
    <footer className="border-t border-white/[0.06] pt-4 text-[11px] text-muted-foreground">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>DokanMela Lead Finder</span>
        <a
          href={OSM_ATTRIBUTION_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="underline decoration-white/20 underline-offset-2 transition-colors hover:text-foreground"
        >
          {OSM_ATTRIBUTION_TEXT}
        </a>
      </div>
    </footer>
  );
}
