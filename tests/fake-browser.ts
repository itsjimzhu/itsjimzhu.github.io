/**
 * Made-up browser objects that are as strict as real ones: their properties and methods
 * live on the prototype and fail with "Illegal invocation" through a proxy, or on any
 * other object. Private fields give that. Everything here is synthetic.
 */

/** Node's own `EventTarget` accepts calls through a proxy. A browser's does not. */
export class StrictEventTarget extends EventTarget {
  #real = true;

  #check() {
    if (!(#real in this)) throw new TypeError("Illegal invocation");
  }
  override addEventListener(...args: Parameters<EventTarget["addEventListener"]>) {
    this.#check();
    super.addEventListener(...args);
  }
  override removeEventListener(...args: Parameters<EventTarget["removeEventListener"]>) {
    this.#check();
    super.removeEventListener(...args);
  }
  override dispatchEvent(event: Event) {
    this.#check();
    return super.dispatchEvent(event);
  }
}

/** `navigator.bluetooth`. */
export class FakeBluetooth extends StrictEventTarget {
  #choose: () => Promise<unknown>;
  constructor(choose: () => Promise<unknown>) {
    super();
    this.#choose = choose;
  }
  // Not `async`, so that a wrong `this` cannot go unnoticed as an ignored rejection.
  requestDevice() {
    return this.#choose();
  }
}

export class FakeStorage {
  #items = new Map<string, string>();
  get length() {
    return this.#items.size;
  }
  key(index: number) {
    return [...this.#items.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.#items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.#items.set(key, value);
  }
  removeItem(key: string) {
    this.#items.delete(key);
  }
}

/** The properties and methods of `object` that work through a proxy. A real one has none. */
export async function usableThroughProxy(object: object): Promise<string[]> {
  const proxy = new Proxy(object, {});
  const usable = Object.keys(object);
  for (let level = Object.getPrototypeOf(object); level && level !== EventTarget.prototype && level !== Object.prototype; ) {
    for (const [name, { get, value }] of Object.entries(Object.getOwnPropertyDescriptors(level) as PropertyDescriptorMap)) {
      if (name === "constructor") continue;
      try {
        await (get ? get.call(proxy) : value.call(proxy, "synthetic", () => {}));
        usable.push(name);
      } catch (error) {
        if (!(error instanceof TypeError)) usable.push(name);
      }
    }
    level = Object.getPrototypeOf(level);
  }
  return usable;
}
