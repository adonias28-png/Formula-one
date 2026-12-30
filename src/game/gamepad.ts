import { GamepadStatus } from './types';

export interface GamepadPollResult {
  connected: boolean;
  active: boolean;
  steer: number; // -1 (left) .. +1 (right)
  throttle: number; // 0..1 analog RT
  throttlePressed: boolean; // true when RT actively engaged (> 0.04)
  brake: number; // 0..1 analog LT or digital Square/X
  drsPressed: boolean; // A / Cross (0) or R1 / RB (5) when auto
  ersOvertakePressed: boolean; // B / Circle (1)
  rbPressed: boolean; // raw RB/R1 (5) held state for auto DRS fallback
  shiftUpJustPressed: boolean; // RB / R1 (5) rising edge
  shiftDownJustPressed: boolean; // LB / L1 (4) rising edge
  lookBackPressed: boolean; // R3 (11) or Select/Back (8)
  cameraJustPressed: boolean; // Y / Triangle (3) rising edge
  pauseJustPressed: boolean; // Start / Options (9) rising edge
}

const DEFAULT_DEADZONE = 0.08;

/**
 * Cleans up raw browser Gamepad ID strings like
 * "Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)"
 * into concise, readable names for toast notifications and settings UI.
 */
export function formatGamepadName(rawId: string): string {
  if (!rawId) return 'Android Controller';
  // Strip trailing parenthetical vendor/product metadata if present
  let cleaned = rawId
    .replace(/\s*\([^)]*Vendor:[^)]*\)/gi, '')
    .replace(/\s*\(STANDARD GAMEPAD[^)]*\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  // If browser formatted as "045e-0b13-Xbox Wireless Controller"
  const hexPrefix = cleaned.match(/^[0-9a-f]{4}-[0-9a-f]{4}-(.+)$/i);
  if (hexPrefix && hexPrefix[1]) {
    cleaned = hexPrefix[1].trim();
  }

  if (!cleaned) return 'Game Controller';
  return cleaned.length > 34 ? `${cleaned.slice(0, 32)}…` : cleaned;
}

function readButtonValue(gp: Gamepad, idx: number): number {
  const btn = gp.buttons[idx];
  if (!btn) return 0;
  if (typeof btn.value === 'number' && btn.value > 0) return btn.value;
  return btn.pressed ? 1 : 0;
}

function isButtonPressed(gp: Gamepad, idx: number): boolean {
  const btn = gp.buttons[idx];
  if (!btn) return false;
  return btn.pressed || btn.value > 0.45;
}

export class GamepadManager {
  private activeIndex: number | null = null;
  private status: GamepadStatus = {
    connected: false,
    name: '',
    id: '',
    index: null,
  };
  private onStatusChange?: (status: GamepadStatus, eventType: 'connected' | 'disconnected') => void;

  // Rising-edge button trackers
  private prevCameraPressed = false;
  private prevPausePressed = false;
  private prevShiftUpPressed = false;
  private prevShiftDownPressed = false;
  private disposed = false;

  constructor(
    onStatusChange?: (status: GamepadStatus, eventType: 'connected' | 'disconnected') => void
  ) {
    this.onStatusChange = onStatusChange;
    if (typeof window !== 'undefined') {
      window.addEventListener('gamepadconnected', this.handleConnected);
      window.addEventListener('gamepaddisconnected', this.handleDisconnected);
      // Scan immediately in case a Bluetooth / USB-C controller was already paired
      this.scanForExistingGamepad();
    }
  }

  public getStatus(): GamepadStatus {
    return { ...this.status };
  }

  private handleConnected = (e: GamepadEvent) => {
    if (this.disposed || !e.gamepad) return;
    this.setConnectedGamepad(e.gamepad);
  };

  private handleDisconnected = (e: GamepadEvent) => {
    if (this.disposed || !e.gamepad) return;
    if (this.activeIndex === e.gamepad.index) {
      // Check if another controller is still connected
      const remaining = this.findFirstConnectedGamepad(e.gamepad.index);
      if (remaining) {
        this.setConnectedGamepad(remaining);
      } else {
        this.clearConnectedGamepad();
      }
    }
  };

  private findFirstConnectedGamepad(excludeIndex?: number): Gamepad | null {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return null;
    }
    try {
      const pads = navigator.getGamepads();
      for (let i = 0; i < pads.length; i++) {
        const gp = pads[i];
        if (gp && gp.connected && gp.index !== excludeIndex) {
          return gp;
        }
      }
    } catch {
      // Some sandboxed iframes restrict getGamepads
    }
    return null;
  }

  private scanForExistingGamepad() {
    const gp = this.findFirstConnectedGamepad();
    if (gp) {
      this.setConnectedGamepad(gp);
    }
  }

  private setConnectedGamepad(gp: Gamepad) {
    const changed = !this.status.connected || this.status.index !== gp.index || this.status.id !== gp.id;
    this.activeIndex = gp.index;
    this.status = {
      connected: true,
      name: formatGamepadName(gp.id),
      id: gp.id,
      index: gp.index,
    };
    this.prevCameraPressed = false;
    this.prevPausePressed = false;
    this.prevShiftUpPressed = false;
    this.prevShiftDownPressed = false;
    if (changed) {
      this.onStatusChange?.({ ...this.status }, 'connected');
    }
  }

  private clearConnectedGamepad() {
    const wasConnected = this.status.connected;
    const prevStatus = { ...this.status };
    this.activeIndex = null;
    this.status = {
      connected: false,
      name: '',
      id: '',
      index: null,
    };
    this.prevCameraPressed = false;
    this.prevPausePressed = false;
    this.prevShiftUpPressed = false;
    this.prevShiftDownPressed = false;
    if (wasConnected) {
      this.onStatusChange?.(
        { connected: false, name: prevStatus.name, id: prevStatus.id, index: null },
        'disconnected'
      );
    }
  }

  /**
   * Poll connected Android / Bluetooth / USB-C gamepads inside the main RAF loop.
   * Applies configurable deadzone (0.08) + steering sensitivity cleanly.
   */
  public poll(sensitivity = 1.0, deadzone = DEFAULT_DEADZONE): GamepadPollResult {
    const empty: GamepadPollResult = {
      connected: false,
      active: false,
      steer: 0,
      throttle: 0,
      throttlePressed: false,
      brake: 0,
      drsPressed: false,
      ersOvertakePressed: false,
      rbPressed: false,
      shiftUpJustPressed: false,
      shiftDownJustPressed: false,
      lookBackPressed: false,
      cameraJustPressed: false,
      pauseJustPressed: false,
    };

    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return empty;
    }

    let pads: (Gamepad | null)[];
    try {
      pads = navigator.getGamepads();
    } catch {
      return empty;
    }

    let gp: Gamepad | null = null;
    if (this.activeIndex !== null && pads[this.activeIndex]?.connected) {
      gp = pads[this.activeIndex];
    } else {
      for (let i = 0; i < pads.length; i++) {
        if (pads[i]?.connected) {
          gp = pads[i];
          break;
        }
      }
    }

    if (!gp) {
      if (this.status.connected) {
        this.clearConnectedGamepad();
      }
      return empty;
    }

    if (!this.status.connected || this.activeIndex !== gp.index) {
      this.setConnectedGamepad(gp);
    }

    // 1. Steering: Left Analog Stick (Axis 0) with deadzone rescaling + D-Pad (Buttons 14 Left / 15 Right)
    let rawAxis = gp.axes.length > 0 ? gp.axes[0] : 0;
    if (!Number.isFinite(rawAxis)) rawAxis = 0;

    let analogSteer = 0;
    const absAxis = Math.abs(rawAxis);
    if (absAxis > deadzone) {
      const rescaled = (absAxis - deadzone) / (1 - deadzone);
      // Slight subtle response curve for precision F1 cornering at center, full authority at lock
      const curved = Math.pow(Math.min(1, rescaled), 1.15);
      analogSteer = Math.sign(rawAxis) * curved;
    }

    const dpadLeft = isButtonPressed(gp, 14);
    const dpadRight = isButtonPressed(gp, 15);
    const dpadSteer = (dpadRight ? 1 : 0) - (dpadLeft ? 1 : 0);

    let steer = dpadSteer !== 0 ? dpadSteer : analogSteer;
    steer = Math.max(-1, Math.min(1, steer * sensitivity));

    // 2. Throttle: Right Trigger (R2 / RT - Button 7)
    // Also handle Android HID controllers that map triggers to axes 5/4 (-1..+1) when button 7 is 0
    let rtValue = readButtonValue(gp, 7);
    if (rtValue === 0 && gp.mapping !== 'standard' && gp.axes.length >= 6) {
      const rtAxis = gp.axes[5];
      if (Number.isFinite(rtAxis) && rtAxis > -0.95 && rtAxis !== 0) {
        rtValue = Math.max(0, Math.min(1, (rtAxis + 1) * 0.5));
      }
    }
    const throttlePressed = rtValue > 0.04;
    const throttle = throttlePressed ? Math.min(1, rtValue) : 0;

    // 3. Brake: Left Trigger (L2 / LT - Button 6) OR Square / X (Button 2)
    let ltValue = readButtonValue(gp, 6);
    if (ltValue === 0 && gp.mapping !== 'standard' && gp.axes.length >= 5) {
      const ltAxis = gp.axes[4];
      if (Number.isFinite(ltAxis) && ltAxis > -0.95 && ltAxis !== 0) {
        ltValue = Math.max(0, Math.min(1, (ltAxis + 1) * 0.5));
      }
    }
    const squareBrake = isButtonPressed(gp, 2) ? 1 : 0;
    const brake = Math.max(ltValue > 0.04 ? Math.min(1, ltValue) : 0, squareBrake);

    // 4. DRS: A / Cross (Button 0). ERS Overtake: B / Circle (Button 1).
    // Manual Shift Paddles: LB / L1 (Button 4) down, RB / R1 (Button 5) up (also usable for DRS in Auto mode).
    const rbPressed = isButtonPressed(gp, 5);
    const lbPressed = isButtonPressed(gp, 4);
    const drsPressed = isButtonPressed(gp, 0);
    const ersOvertakePressed = isButtonPressed(gp, 1);
    const shiftUpJustPressed = rbPressed && !this.prevShiftUpPressed;
    this.prevShiftUpPressed = rbPressed;
    const shiftDownJustPressed = lbPressed && !this.prevShiftDownPressed;
    this.prevShiftDownPressed = lbPressed;

    // 4b. Look Back: R3 (Button 11) or Select/Back (Button 8)
    const lookBackPressed = isButtonPressed(gp, 11) || isButtonPressed(gp, 8);

    // 5. Switch Camera: Y / Triangle (Button 3) — rising edge
    const cameraPressed = isButtonPressed(gp, 3);
    const cameraJustPressed = cameraPressed && !this.prevCameraPressed;
    this.prevCameraPressed = cameraPressed;

    // 6. Pause / Resume: Start / Options (Button 9) — rising edge
    const pausePressed = isButtonPressed(gp, 9);
    const pauseJustPressed = pausePressed && !this.prevPausePressed;
    this.prevPausePressed = pausePressed;

    const active =
      Math.abs(steer) > 0.01 ||
      throttlePressed ||
      brake > 0.04 ||
      drsPressed ||
      ersOvertakePressed ||
      rbPressed ||
      lbPressed ||
      lookBackPressed ||
      cameraJustPressed ||
      pauseJustPressed;

    return {
      connected: true,
      active,
      steer,
      throttle,
      throttlePressed,
      brake,
      drsPressed,
      ersOvertakePressed,
      rbPressed,
      shiftUpJustPressed,
      shiftDownJustPressed,
      lookBackPressed,
      cameraJustPressed,
      pauseJustPressed,
    };
  }

  public dispose() {
    this.disposed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener('gamepadconnected', this.handleConnected);
      window.removeEventListener('gamepaddisconnected', this.handleDisconnected);
    }
  }
}
