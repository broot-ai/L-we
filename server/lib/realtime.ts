// Echtzeit-Verteiler. Ereignisse werden IMMER erst gespeichert und dann verteilt.
// Die Plattform (Durable Object / Bun) setzt den Transport über setTransport().
export interface LiveEvent { type: string; [k: string]: unknown }
type Transport = (channel: string, ev: LiveEvent) => void;

let transport: Transport = () => {};
export function setTransport(t: Transport) { transport = t; }

/** an alle Leitstellen-Verbindungen */
export function toAdmins(ev: LiveEvent) { try { transport("admin", ev); } catch { /* Verteilung darf nie einen Vorgang scheitern lassen */ } }
/** an alle Verbindungen eines Mitarbeiters/Benutzers */
export function toUser(userId: number, ev: LiveEvent) { try { transport("user:" + userId, ev); } catch { /* egal */ } }
