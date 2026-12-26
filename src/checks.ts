export interface BrowserFacts {
  secureContext: boolean;
  webBluetooth: boolean;
  bluetoothAvailable: boolean;
}

export interface Check {
  label: string;
  ok: boolean;
}

export function buildChecks(facts: BrowserFacts): Check[] {
  return [
    { label: "Secure page (HTTPS or localhost)", ok: facts.secureContext },
    { label: "Browser supports Web Bluetooth", ok: facts.webBluetooth },
    { label: "Bluetooth adapter available", ok: facts.bluetoothAvailable },
  ];
}