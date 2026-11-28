// Services Bilo can pay for, and the VTPass service IDs behind them.

export type ServiceKind = "airtime" | "data" | "electricity";

export type Network = {
  id: "mtn" | "airtel" | "glo" | "9mobile";
  name: string;
  airtimeServiceId: string;
  dataServiceId: string;
  color: string;
  prefixes: string[];
};

export const NETWORKS: Network[] = [
  {
    id: "mtn",
    name: "MTN",
    airtimeServiceId: "mtn",
    dataServiceId: "mtn-data",
    color: "#FFCB05",
    prefixes: ["0703", "0706", "0803", "0806", "0810", "0813", "0814", "0816", "0903", "0906", "0913", "0916", "07025", "07026", "0704"],
  },
  {
    id: "airtel",
    name: "Airtel",
    airtimeServiceId: "airtel",
    dataServiceId: "airtel-data",
    color: "#E40000",
    prefixes: ["0701", "0708", "0802", "0808", "0812", "0901", "0902", "0904", "0907", "0912", "0911"],
  },
  {
    id: "glo",
    name: "Glo",
    airtimeServiceId: "glo",
    dataServiceId: "glo-data",
    color: "#2E9E3E",
    prefixes: ["0705", "0805", "0807", "0811", "0815", "0905", "0915"],
  },
  {
    id: "9mobile",
    name: "9mobile",
    airtimeServiceId: "etisalat",
    dataServiceId: "etisalat-data",
    color: "#006B3F",
    prefixes: ["0809", "0817", "0818", "0908", "0909"],
  },
];

export type Disco = { id: string; name: string; region: string };

export const DISCOS: Disco[] = [
  { id: "ikeja-electric", name: "Ikeja Electric", region: "Lagos (IKEDC)" },
  { id: "eko-electric", name: "Eko Electric", region: "Lagos (EKEDC)" },
  { id: "abuja-electric", name: "Abuja Electric", region: "FCT, Niger, Kogi, Nasarawa (AEDC)" },
  { id: "kano-electric", name: "Kano Electric", region: "Kano, Katsina, Jigawa (KEDCO)" },
  { id: "portharcourt-electric", name: "Port Harcourt Electric", region: "Rivers, Bayelsa, Cross River, Akwa Ibom (PHED)" },
  { id: "jos-electric", name: "Jos Electric", region: "Plateau, Bauchi, Benue, Gombe (JED)" },
  { id: "kaduna-electric", name: "Kaduna Electric", region: "Kaduna, Kebbi, Sokoto, Zamfara (KAEDCO)" },
  { id: "enugu-electric", name: "Enugu Electric", region: "Enugu, Abia, Anambra, Ebonyi, Imo (EEDC)" },
  { id: "ibadan-electric", name: "Ibadan Electric", region: "Oyo, Ogun, Osun, Kwara (IBEDC)" },
  { id: "benin-electric", name: "Benin Electric", region: "Edo, Delta, Ondo, Ekiti (BEDC)" },
  { id: "aba-electric", name: "Aba Electric", region: "Aba ring-fenced (APLE)" },
  { id: "yola-electric", name: "Yola Electric", region: "Adamawa, Borno, Taraba, Yobe (YEDC)" },
];

export const LIMITS = {
  airtime: { min: 50, max: 10_000 },
  electricity: { min: 1_000, max: 100_000 },
};

/** Normalise to 11-digit local format (0XXXXXXXXXX). Returns null if invalid. */
export function normalisePhone(input: string): string | null {
  const digits = input.replace(/\D/g, "");
  let local = digits;
  if (digits.startsWith("234") && digits.length === 13) local = "0" + digits.slice(3);
  else if (digits.length === 10 && !digits.startsWith("0")) local = "0" + digits;
  return /^0[789][01]\d{8}$/.test(local) ? local : null;
}

export function detectNetwork(phone: string): Network | null {
  const p = normalisePhone(phone);
  if (!p) return null;
  // Longest prefix first so 5-digit prefixes win over 4-digit ones.
  let best: { n: Network; len: number } | null = null;
  for (const n of NETWORKS) {
    for (const pre of n.prefixes) {
      if (p.startsWith(pre) && (!best || pre.length > best.len)) best = { n, len: pre.length };
    }
  }
  return best?.n ?? null;
}

export function networkById(id: string) {
  return NETWORKS.find((n) => n.id === id) ?? null;
}

export function discoById(id: string) {
  return DISCOS.find((d) => d.id === id) ?? null;
}
