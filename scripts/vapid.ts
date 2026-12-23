// VAPID-Schlüssel für Web Push erzeugen → Werte in .env eintragen.
import { generateVapidKeys } from "../server/lib/push";
const k = await generateVapidKeys();
console.log(`VAPID_PUBLIC_KEY=${k.publicKey}\nVAPID_PRIVATE_KEY=${k.privateKey}\nVAPID_SUBJECT=mailto:it@example.com`);
