// Multi-select of objects for a worker's own choice (registration form, start screen without assignment).
import { siteLabel, groupSites, gridCols, isGeneralSite } from "../../server/lib/sites";
import { t, tr, useLang } from "./i18n";
import { Icon } from "./icons";

export type PickSite = { id: number; code: string; name?: string | null };
const siteName = (s: PickSite) => s.name || tr(siteLabel(s.code));

export function SitePicker({ sites, value, onChange, loading }: { sites: PickSite[]; value: number[]; onChange: (ids: number[]) => void; loading?: boolean }) {
  useLang();
  const on = new Set(value);
  const toggle = (id: number) => onChange(on.has(id) ? value.filter((x) => x !== id) : [...value, id]);
  if (loading) return <div className="site-grid cols-3">{Array.from({ length: 6 }, (_, i) => <div key={i} className="sk sk-site" />)}</div>;
  return (
    <div className="site-pick">
      {groupSites(sites).map((g) => {
        const all = g.sites.every((s) => on.has(s.id));
        return (
          <div key={g.title} className="site-block" role="group" aria-label={tr(g.title)}>
            <div className="site-block-title">
              <span>{tr(g.title)}</span>
              {g.sites.length > 1 && (
                <button type="button" className="site-all" onClick={() => onChange(all ? value.filter((x) => !g.sites.some((s) => s.id === x)) : [...new Set([...value, ...g.sites.map((s) => s.id)])])}>
                  {all ? t("Keine") : t("Alle")}
                </button>
              )}
            </div>
            <div className={`site-grid cols-${gridCols(g.sites)}`}>
              {g.sites.map((s) => (
                <button type="button" key={s.id} role="checkbox" aria-checked={on.has(s.id)} data-code={s.code}
                  className={`site ${on.has(s.id) ? "site-on" : ""} ${isGeneralSite(s.code) ? "site-wide" : ""}`} onClick={() => toggle(s.id)}>
                  {on.has(s.id) && <Icon n="check" s={14} />}{siteName(s)}
                </button>
              ))}
            </div>
          </div>
        );
      })}
      <p className="hint site-pick-n">{value.length ? t("{n} Objekt(e) gewählt", { n: value.length }) : t("Mehrere Objekte möglich.")}</p>
    </div>
  );
}
