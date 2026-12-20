import type { CenterStatus } from "../../../shared/types";

export interface HostFixtureState {
  status: CenterStatus;
  infos: unknown;
  keyStatus: { kid: string; previousKid: string | null };
  rotated: boolean;
  failStatusOnce: boolean;
  failRotate: boolean;
  failInfos: boolean;
}

export const AUTH_PARAMS = {
  appId: "com.wasmnest.auth-center",
  uiContract: "nsh-ui/1",
  initialRoute: "/",
  locale: "zh-CN",
  theme: { preset: "default", mode: "system", resolved: "light" },
  platform: "linux",
  surface: "main",
  contribution: false,
  appsControl: false,
  assets: ["icon.svg"],
};

export function centerStatus(overrides: Partial<CenterStatus> = {}): CenterStatus {
  return {
    state: "not_ready",
    reason: "registration denied by host",
    owner: null,
    centerId: null,
    methods: [
      { id: "pairing_code", available: false },
      { id: "qr", available: false },
      { id: "biometric", available: false },
      { id: "jwt", available: false },
    ],
    version: "0.0.2",
    ...overrides,
  };
}

export function makeAuthHost(overrides: Partial<HostFixtureState> = {}) {
  const state: HostFixtureState = {
    status: centerStatus(),
    infos: [
      { id: "com.wasmnest.bedcode", state: "active" },
      { id: "com.wasmnest.file-transfer", state: "needs_approval" },
    ],
    keyStatus: { kid: "g1", previousKid: null },
    rotated: false,
    failStatusOnce: false,
    failRotate: false,
    failInfos: false,
    ...overrides,
  };
  const handlers: Record<string, unknown> = {
    route: () => undefined,
    "app.backResult": () => ({ ok: true }),
    "host.plugin_list_loaded": () => {
      if (state.failInfos) {
        throw Object.assign(
          new Error(JSON.stringify({ code: "ERR_PERMISSION_DENIED", request_id: "info-1" })),
          { code: "ERR_NSH_HOST_ERROR" },
        );
      }
      return state.infos;
    },
    "app.invoke": (data: any) => {
      switch (data.command) {
        case "auth-center.status":
          if (state.failStatusOnce) {
            state.failStatusOnce = false;
            throw Object.assign(
              new Error(JSON.stringify({ code: "ERR_PERMISSION_DENIED", request_id: "s-1" })),
              { code: "ERR_NSH_HOST_ERROR" },
            );
          }
          return state.status;
        case "auth-center.keys.status":
          return state.rotated ? { kid: "g2", previousKid: "g1" } : state.keyStatus;
        case "auth-center.keys.rotate":
          if (state.failRotate) {
            throw Object.assign(
              new Error(JSON.stringify({ code: "ERR_HOST_ERROR", request_id: "k-1" })),
              { code: "ERR_NSH_HOST_ERROR" },
            );
          }
          state.rotated = true;
          return { rotated: true, kid: "g2", previousKid: "g1" };
        default:
          throw new Error(`unexpected command: ${data.command}`);
      }
    },
  };
  return { state, host: { params: AUTH_PARAMS, handlers } };
}
