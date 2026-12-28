"use client";

/** Web Push on this device: what the browser can do, subscribing and unsubscribing, and
 * the devices the server knows (`/notifications/push`). The preferences themselves live
 * in `/settings.notifications`. */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiDelete, apiGet, apiPost } from "./apiClient";

export interface PushDevice {
  id: string;
  label: string | null;
  created_at: string;
  last_success_at: string | null;
  /** SHA-256 of the endpoint, to recognise this browser's own row. */
  endpoint_hash: string;
}

export interface PushConfig {
  /** False when the server has no keys: nothing can be sent. */
  available: boolean;
  public_key: string | null;
  devices: PushDevice[];
}

export interface PushTestResult {
  sent: number;
  failed: number;
  removed: number;
}

export interface LocalPush {
  /** `ios-install`: iPhone/iPad allow notifications only to the Home Screen app. */
  support: "ok" | "ios-install" | "unsupported";
  permission: NotificationPermission;
  endpointHash: string | null;
  /** The server key this browser subscribed with. */
  serverKey: string | null;
}

const BASE = "/notifications/push";
const CONFIG_KEY = ["push", "config"] as const;
const LOCAL_KEY = ["push", "local"] as const;

function support(): LocalPush["support"] {
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (ios && !standalone) return "ios-install";
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window ? "ok" : "unsupported";
}

function toBase64Url(bytes: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration();
  return (await registration?.pushManager.getSubscription()) ?? null;
}

function keyOf(subscription: PushSubscription): string | null {
  const key = subscription.options.applicationServerKey;
  return key ? toBase64Url(key) : null;
}

async function readLocal(): Promise<LocalPush> {
  const can = support();
  if (can !== "ok") return { support: can, permission: "default", endpointHash: null, serverKey: null };
  const subscription = await currentSubscription();
  return {
    support: can,
    permission: Notification.permission,
    endpointHash: subscription ? await sha256Hex(subscription.endpoint) : null,
    serverKey: subscription ? keyOf(subscription) : null,
  };
}

async function readyRegistration(): Promise<ServiceWorkerRegistration> {
  await navigator.serviceWorker.register("/sw.js");
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error("Service worker non pronto")), 10_000)),
  ]);
}

function deviceLabel(): string {
  const agent = navigator.userAgent;
  if (/iPhone/.test(agent)) return "iPhone";
  if (/iPad/.test(agent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) return "iPad";
  if (/Android/.test(agent)) return "Android";
  if (/Mac/.test(agent)) return "Mac";
  if (/Windows/.test(agent)) return "Windows";
  return "Browser";
}

async function subscribeThisDevice(publicKey: string, devices: PushDevice[]): Promise<void> {
  const registration = await readyRegistration();
  let subscription = await registration.pushManager.getSubscription();
  if (subscription) {
    // Reuse it only if this account has it under the current key: otherwise it may be
    // expired, or another account's, and a fresh one is the clean answer.
    const hash = await sha256Hex(subscription.endpoint);
    if (keyOf(subscription) !== publicKey || !devices.some((d) => d.endpoint_hash === hash)) {
      await subscription.unsubscribe();
      subscription = null;
    }
  }
  subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromBase64Url(publicKey) });
  const { endpoint, keys } = subscription.toJSON();
  try {
    await apiPost<PushDevice>(`${BASE}/subscriptions`, { endpoint, keys, label: deviceLabel() });
  } catch (error) {
    await subscription.unsubscribe().catch(() => false);
    throw error;
  }
}

/** Longest the way out waits on the browser and the server. */
const FORGET_TIMEOUT_MS = 4_000;

/** On logout and account deletion this browser stops receiving the account's
 * notifications. Best effort: it never throws and never holds the exit for long, so it
 * works without network too. A deleted account has no server row left to remove. */
export async function forgetThisDevice({ accountDeleted = false }: { accountDeleted?: boolean } = {}): Promise<void> {
  const forget = async () => {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
    const subscription = await currentSubscription();
    if (!subscription) return;
    const hash = await sha256Hex(subscription.endpoint);
    // The browser first: it needs no network, and the server drops a dead address by itself.
    await subscription.unsubscribe();
    if (accountDeleted) return;
    const { devices } = await apiGet<PushConfig>(BASE);
    const own = devices.find((device) => device.endpoint_hash === hash);
    if (own) await apiDelete<{ removed: boolean }>(`${BASE}/subscriptions/${own.id}`);
  };
  await Promise.race([
    forget().catch(() => {}),
    new Promise<void>((resolve) => window.setTimeout(resolve, FORGET_TIMEOUT_MS)),
  ]);
}

/** Must be called straight from a tap: browsers ignore a permission request otherwise. */
export function askPermission(): Promise<NotificationPermission> {
  return Notification.requestPermission();
}

export function usePushConfig() {
  return useQuery({
    queryKey: CONFIG_KEY,
    queryFn: ({ signal }) => apiGet<PushConfig>(BASE, undefined, signal),
    staleTime: 0,
    gcTime: 0,
  });
}

/** Re-read on focus: the permission can change in the system settings meanwhile. */
export function useLocalPush() {
  return useQuery({ queryKey: LOCAL_KEY, queryFn: readLocal, staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: true });
}

function usePushRefresh() {
  const queryClient = useQueryClient();
  return () => Promise.all([queryClient.invalidateQueries({ queryKey: CONFIG_KEY }), queryClient.invalidateQueries({ queryKey: LOCAL_KEY })]);
}

export function useEnablePush() {
  const refresh = usePushRefresh();
  return useMutation({
    mutationFn: async ({ permission, config }: { permission: Promise<NotificationPermission>; config: PushConfig }) => {
      const answer = await permission;
      if (answer === "granted" && config.public_key) await subscribeThisDevice(config.public_key, config.devices);
      return answer;
    },
    onSettled: refresh,
  });
}

/** Remove a device; when it is this one, the browser's subscription goes too. */
export function useRemovePushDevice() {
  const refresh = usePushRefresh();
  return useMutation({
    mutationFn: async ({ id, thisDevice }: { id: string; thisDevice: boolean }) => {
      await apiDelete<{ removed: boolean }>(`${BASE}/subscriptions/${id}`);
      if (thisDevice) await (await currentSubscription())?.unsubscribe();
    },
    onSettled: refresh,
  });
}

export function useTestPush() {
  const refresh = usePushRefresh();
  return useMutation({
    mutationFn: (deviceId: string) => apiPost<PushTestResult>(`${BASE}/test`, { device_id: deviceId }),
    onSettled: refresh,
  });
}
