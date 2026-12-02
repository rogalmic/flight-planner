/**
 * Cockpit Backup Instruments, 3D 1-Click Level Calibration & Audible G-Tone Controller
 * Uses standard browser DeviceMotionEvent, DeviceOrientationEvent, GPS fixes, and Web Audio API.
 */

export const STANDARD_GRAVITY = 9.80665;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const STORAGE_CAL_KEY = 'vfr_planner_imu_cal_v1';

export function vecLen([x, y, z]) {
  return Math.hypot(x, y, z);
}

export function normalizeVec3([x, y, z]) {
  const len = Math.hypot(x, y, z);
  if (len < 1e-9) return [0, 0, 1];
  return [x / len, y / len, z / len];
}

export function dotVec3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function crossVec3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

/**
 * Convert W3C DeviceOrientation Euler angles (beta, gamma in degrees) into the
 * World-Up unit vector expressed in phone body coordinates (X right, Y top, Z out of screen).
 */
export function orientationUpVector(betaDeg, gammaDeg) {
  const b = (betaDeg || 0) * DEG_TO_RAD;
  const g = (gammaDeg || 0) * DEG_TO_RAD;
  const cosB = Math.cos(b);
  return normalizeVec3([-cosB * Math.sin(g), Math.sin(b), cosB * Math.cos(g)]);
}

/**
 * Map screen orientation angle (0, 90, 180, 270/-90) to screen-right and screen-top
 * unit vectors in physical phone body coordinates.
 */
export function screenAxesInBody(screenAngleDeg = 0) {
  const rad = (screenAngleDeg || 0) * DEG_TO_RAD;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return {
    screenRight: [c, -s, 0],
    screenTop: [s, c, 0]
  };
}

/**
 * Construct an orthonormal 3D Aircraft Reference Frame (eRight, eFwd, eUp) in phone body
 * coordinates from a measured 1G Upward vector during straight-and-level flight.
 * Works for any mounting angle (flat kneeboard, tilted yoke mount, vertical panel, portrait/landscape).
 */
export function buildLevelCalibrationFrame(upBodyVec, screenAngleDeg = 0) {
  const eUp = normalizeVec3(upBodyVec);
  const { screenRight, screenTop } = screenAxesInBody(screenAngleDeg);

  // Project screen-right perpendicular to aircraft Up to form right-wing axis
  let candRight = screenRight;
  if (Math.abs(dotVec3(candRight, eUp)) > 0.95) {
    candRight = crossVec3(screenTop, eUp);
  }
  const projDot = dotVec3(candRight, eUp);
  const eRight = normalizeVec3([
    candRight[0] - projDot * eUp[0],
    candRight[1] - projDot * eUp[1],
    candRight[2] - projDot * eUp[2]
  ]);

  // Right-handed aircraft frame: Right x Forward = Up => Forward = Up x Right
  const eFwd = normalizeVec3(crossVec3(eUp, eRight));

  return {
    eRight,
    eFwd,
    eUp,
    screenAngleDeg: Math.round(screenAngleDeg || 0),
    calibratedAt: Date.now()
  };
}

/**
 * Compute live cockpit instrument readouts from calibrated frame and smoothed IMU vectors:
 * - gLoad: total proper acceleration in G (1.0 in level flight, 2.0 in 60° bank)
 * - ballNorm: slip/skid ball position in [-1..+1] (0 = coordinated, + = right slip -> step right)
 * - turnRateDegPerSec: yaw/heading rate in deg/s (+3.0 = standard Rate-1 right turn)
 * - pitchDeg: nose pitch relative to calibrated level (+ = nose up)
 * - bankDeg: roll/bank relative to calibrated level (+ = right wing down)
 */
export function computeCockpitReadouts({
  frame,
  accUpBody,
  rotRateBodyDegPerSec = [0, 0, 0],
  worldUpBody = null
}) {
  const activeFrame =
    frame || buildLevelCalibrationFrame([0, 0.7071, 0.7071], 0);

  const gMag = vecLen(accUpBody);
  const gLoad = gMag / STANDARD_GRAVITY;

  const aRight = dotVec3(accUpBody, activeFrame.eRight);
  const aUp = dotVec3(accUpBody, activeFrame.eUp);
  const slipAngleDeg =
    Math.atan2(-aRight, Math.max(1.8, Math.abs(aUp))) * RAD_TO_DEG;
  // +/-6.5 deg lateral angle corresponds to +/-0.5 (edges of center cage lines)
  const ballNorm = clamp(slipAngleDeg / 13, -1, 1);

  const vertAxis = worldUpBody || activeFrame.eUp;
  const turnRateDegPerSec = -dotVec3(rotRateBodyDegPerSec, vertAxis);

  const upRef = worldUpBody || (gMag > 1.0 ? normalizeVec3(accUpBody) : activeFrame.eUp);
  const ux = dotVec3(upRef, activeFrame.eRight);
  const uy = dotVec3(upRef, activeFrame.eFwd);
  const uz = dotVec3(upRef, activeFrame.eUp);

  const pitchDeg = Math.asin(clamp(uy, -1, 1)) * RAD_TO_DEG;
  const bankDeg = Math.atan2(-ux, uz) * RAD_TO_DEG;

  return {
    gLoad,
    ballNorm,
    turnRateDegPerSec,
    pitchDeg,
    bankDeg
  };
}

/**
 * Stateful GPS Vertical Speed (VSI) smoother using exponential moving average over altitude fixes.
 */
export function createGpsVsiTracker() {
  let prevAltM = null;
  let prevTimeMs = 0;
  let smoothedVsiMps = null;

  return {
    reset() {
      prevAltM = null;
      prevTimeMs = 0;
      smoothedVsiMps = null;
    },
    pushFix(altitudeMeters, timestampMs = Date.now(), altAccuracyM = null) {
      if (!Number.isFinite(altitudeMeters)) return smoothedVsiMps;
      if (Number.isFinite(altAccuracyM) && altAccuracyM > 70) {
        return smoothedVsiMps;
      }
      if (prevAltM !== null && prevTimeMs > 0) {
        const dtSec = (timestampMs - prevTimeMs) / 1000;
        if (dtSec >= 0.7 && dtSec <= 20) {
          const rawMps = clamp((altitudeMeters - prevAltM) / dtSec, -40, 40);
          const alpha = 1 - Math.exp(-dtSec / 3.5);
          smoothedVsiMps =
            smoothedVsiMps === null
              ? rawMps
              : smoothedVsiMps + alpha * (rawMps - smoothedVsiMps);
          prevAltM = altitudeMeters;
          prevTimeMs = timestampMs;
        } else if (dtSec > 20) {
          prevAltM = altitudeMeters;
          prevTimeMs = timestampMs;
          smoothedVsiMps = 0;
        }
      } else {
        prevAltM = altitudeMeters;
        prevTimeMs = timestampMs;
      }
      return smoothedVsiMps;
    },
    getVsiMps() {
      return smoothedVsiMps;
    }
  };
}

function getScreenOrientationDeg() {
  if (typeof window === 'undefined') return 0;
  const angle =
    window.screen?.orientation?.angle ??
    (typeof window.orientation === 'number' ? window.orientation : 0);
  return ((Math.round(angle / 90) * 90) % 360 + 360) % 360;
}

function detectInitialAccSign() {
  if (typeof navigator === 'undefined') return 1;
  const isAppleTouch =
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return isAppleTouch ? -1 : 1;
}

function loadSavedCalibrationMap() {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(STORAGE_CAL_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveCalibrationForOrientation(screenAngleDeg, frame) {
  if (typeof localStorage === 'undefined') return;
  try {
    const map = loadSavedCalibrationMap();
    map[String(screenAngleDeg)] = frame;
    localStorage.setItem(STORAGE_CAL_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export function createInstrumentsController({ onUpdate, onStateChange }) {
  let active = false;
  let expanded = false;
  let audioEnabled = true;

  let accSign = detectInitialAccSign();
  let calFrame = null;
  let isUserCalibrated = false;

  // Smoothed sensor state
  let smoothAccUp = null;
  let smoothRotRate = [0, 0, 0];
  let latestWorldUp = null;
  let compassHeadingDeg = null;
  let compassAccuracyDeg = null;

  let gMin = null;
  let gMax = null;
  let lastMotionMs = 0;
  let lastUiEmitMs = 0;
  let hasSensorData = false;
  let noSensorTimer = null;
  let sensorErrorNote = '';

  // Latest GPS snapshot fed from main.js
  const vsiTracker = createGpsVsiTracker();
  let gpsSnap = {
    active: false,
    speedMps: null,
    trackDeg: null,
    altitudeM: null,
    vsiMps: null
  };

  // Web Audio state
  let audioCtx = null;
  let oscNode = null;
  let gainNode = null;

  function playChirp(ctx) {
    if (!audioEnabled) return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(660, now);
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.08);
      gain.gain.setValueAtTime(0.075, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.095);
    } catch {
      // ignore
    }
  }

  function updateAudioPitch(gVal) {
    if (!audioCtx || !oscNode || !gainNode || audioCtx.state !== 'running') {
      return;
    }
    const now = audioCtx.currentTime;
    if (!audioEnabled || !Number.isFinite(gVal) || (gVal >= 0.88 && gVal <= 1.12)) {
      gainNode.gain.setTargetAtTime(0, now, 0.04);
      return;
    }

    let freq = 440;
    let gain = 0.05;
    if (gVal > 1.12) {
      const excess = Math.min(3.5, gVal - 1.12);
      freq = 440 + excess * 350;
      gain = Math.min(0.18, 0.045 + excess * 0.065);
    } else {
      const deficit = Math.min(0.88, 0.88 - gVal);
      freq = Math.max(175, 370 - (deficit / 0.88) * 195);
      gain = Math.min(0.18, 0.045 + (deficit / 0.88) * 0.135);
    }

    oscNode.frequency.setTargetAtTime(freq, now, 0.035);
    gainNode.gain.setTargetAtTime(gain, now, 0.035);
  }

  function loadCalibrationForCurrentScreen() {
    const angle = getScreenOrientationDeg();
    const saved = loadSavedCalibrationMap()[String(angle)];
    if (saved && Array.isArray(saved.eUp) && Array.isArray(saved.eRight) && Array.isArray(saved.eFwd)) {
      calFrame = saved;
      isUserCalibrated = true;
    } else {
      calFrame = null;
      isUserCalibrated = false;
    }
  }

  function emitState() {
    onStateChange?.({
      active,
      expanded,
      audioEnabled,
      isUserCalibrated,
      hasSensorData,
      sensorErrorNote
    });
  }

  function emitReadouts(force = false) {
    const nowMs = performance.now();
    if (!force && nowMs - lastUiEmitMs < 80) return;
    lastUiEmitMs = nowMs;

    let imu = null;
    if (smoothAccUp) {
      imu = computeCockpitReadouts({
        frame: calFrame,
        accUpBody: smoothAccUp,
        rotRateBodyDegPerSec: smoothRotRate,
        worldUpBody: latestWorldUp
      });
    }

    onUpdate?.({
      hasSensorData,
      sensorErrorNote,
      isUserCalibrated,
      imu,
      gMin,
      gMax,
      compassHeadingDeg,
      compassAccuracyDeg,
      gps: gpsSnap
    });
  }

  function handleOrientation(evt) {
    if (!active) return;
    if (Number.isFinite(evt.beta) && Number.isFinite(evt.gamma)) {
      latestWorldUp = orientationUpVector(evt.beta, evt.gamma);
    }
    if (Number.isFinite(evt.webkitCompassHeading) && evt.webkitCompassHeading >= 0) {
      compassHeadingDeg = evt.webkitCompassHeading;
      compassAccuracyDeg = Number.isFinite(evt.webkitCompassAccuracy)
        ? evt.webkitCompassAccuracy
        : null;
    } else if (evt.absolute === true && Number.isFinite(evt.alpha)) {
      compassHeadingDeg = ((360 - evt.alpha) % 360 + 360) % 360;
    }
  }

  function handleAbsoluteOrientation(evt) {
    if (!active || !Number.isFinite(evt.alpha)) return;
    compassHeadingDeg = ((360 - evt.alpha) % 360 + 360) % 360;
  }

  function handleMotion(evt) {
    if (!active) return;
    const acc = evt.accelerationIncludingGravity;
    if (
      !acc ||
      !Number.isFinite(acc.x) ||
      !Number.isFinite(acc.y) ||
      !Number.isFinite(acc.z)
    ) {
      return;
    }

    if (noSensorTimer) {
      clearTimeout(noSensorTimer);
      noSensorTimer = null;
    }
    if (!hasSensorData) {
      hasSensorData = true;
      sensorErrorNote = '';
      emitState();
    }

    // Physics cross-check for iOS (-g) vs Android (+g) sign convention near 1G
    const rawMag = Math.hypot(acc.x, acc.y, acc.z);
    if (latestWorldUp && rawMag > 7.0 && rawMag < 12.5) {
      const dot = acc.x * latestWorldUp[0] + acc.y * latestWorldUp[1] + acc.z * latestWorldUp[2];
      if (dot < -3.5) accSign = -1;
      else if (dot > 3.5) accSign = 1;
    }

    const upRaw = [acc.x * accSign, acc.y * accSign, acc.z * accSign];
    const nowMs = performance.now();
    const dt =
      lastMotionMs > 0
        ? clamp((nowMs - lastMotionMs) / 1000, 0.005, 0.25)
        : 0.02;
    lastMotionMs = nowMs;

    const alphaAcc = 1 - Math.exp(-dt / 0.18);
    if (!smoothAccUp) {
      smoothAccUp = upRaw;
    } else {
      smoothAccUp = [
        smoothAccUp[0] + alphaAcc * (upRaw[0] - smoothAccUp[0]),
        smoothAccUp[1] + alphaAcc * (upRaw[1] - smoothAccUp[1]),
        smoothAccUp[2] + alphaAcc * (upRaw[2] - smoothAccUp[2])
      ];
    }

    const rr = evt.rotationRate;
    if (rr && (Number.isFinite(rr.beta) || Number.isFinite(rr.gamma) || Number.isFinite(rr.alpha))) {
      const rawRate = [rr.beta || 0, rr.gamma || 0, rr.alpha || 0];
      const alphaGyro = 1 - Math.exp(-dt / 0.22);
      smoothRotRate = [
        smoothRotRate[0] + alphaGyro * (rawRate[0] - smoothRotRate[0]),
        smoothRotRate[1] + alphaGyro * (rawRate[1] - smoothRotRate[1]),
        smoothRotRate[2] + alphaGyro * (rawRate[2] - smoothRotRate[2])
      ];
    }

    // Automatic initial baseline frame if no saved calibration exists yet
    if (!calFrame && rawMag > 8.2 && rawMag < 11.4) {
      const refUp = latestWorldUp || smoothAccUp;
      calFrame = buildLevelCalibrationFrame(refUp, getScreenOrientationDeg());
      isUserCalibrated = false;
    }

    const gSmoothVal = vecLen(smoothAccUp) / STANDARD_GRAVITY;
    if (gMin === null || gSmoothVal < gMin) gMin = gSmoothVal;
    if (gMax === null || gSmoothVal > gMax) gMax = gSmoothVal;

    updateAudioPitch(gSmoothVal);
    emitReadouts(false);
  }

  function handleScreenOrientationChange() {
    if (!active) return;
    loadCalibrationForCurrentScreen();
    emitState();
    emitReadouts(true);
  }

  async function start() {
    if (active) {
      expanded = true;
      emitState();
      emitReadouts(true);
      return true;
    }

    // Synchronously unlock Web Audio inside user gesture before any await (critical on iOS)
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) {
      if (!audioCtx) audioCtx = new AudioCtx();
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
    }

    if (
      typeof DeviceMotionEvent !== 'undefined' &&
      typeof DeviceMotionEvent.requestPermission === 'function'
    ) {
      try {
        const motionPerm = await DeviceMotionEvent.requestPermission();
        if (motionPerm !== 'granted') {
          sensorErrorNote = 'Motion sensor permission denied';
          emitState();
          return false;
        }
      } catch {
        sensorErrorNote = 'Motion sensors require HTTPS & permission';
        emitState();
        return false;
      }
    }

    if (
      typeof DeviceOrientationEvent !== 'undefined' &&
      typeof DeviceOrientationEvent.requestPermission === 'function'
    ) {
      try {
        await DeviceOrientationEvent.requestPermission();
      } catch {
        // non-fatal if orientation permission was combined or skipped
      }
    }

    active = true;
    expanded = true;
    smoothAccUp = null;
    smoothRotRate = [0, 0, 0];
    latestWorldUp = null;
    gMin = null;
    gMax = null;
    lastMotionMs = 0;
    lastUiEmitMs = 0;
    hasSensorData = false;
    sensorErrorNote = '';
    loadCalibrationForCurrentScreen();

    if (audioCtx) {
      playChirp(audioCtx);
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = 440;
      gain.gain.value = 0;
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      oscNode = osc;
      gainNode = gain;
    }

    window.addEventListener('devicemotion', handleMotion);
    window.addEventListener('deviceorientation', handleOrientation);
    window.addEventListener('deviceorientationabsolute', handleAbsoluteOrientation);
    window.screen?.orientation?.addEventListener?.('change', handleScreenOrientationChange);

    noSensorTimer = setTimeout(() => {
      if (active && !hasSensorData) {
        sensorErrorNote = window.isSecureContext
          ? 'No IMU sensor (GPS-only on desktop)'
          : 'IMU requires HTTPS';
        emitState();
        emitReadouts(true);
      }
    }, 1500);

    emitState();
    emitReadouts(true);
    return true;
  }

  function stop() {
    active = false;
    expanded = false;
    window.removeEventListener('devicemotion', handleMotion);
    window.removeEventListener('deviceorientation', handleOrientation);
    window.removeEventListener('deviceorientationabsolute', handleAbsoluteOrientation);
    window.screen?.orientation?.removeEventListener?.('change', handleScreenOrientationChange);

    if (noSensorTimer) {
      clearTimeout(noSensorTimer);
      noSensorTimer = null;
    }

    if (gainNode && audioCtx) {
      try {
        const now = audioCtx.currentTime;
        gainNode.gain.cancelScheduledValues(now);
        gainNode.gain.setTargetAtTime(0, now, 0.015);
      } catch {
        // ignore
      }
    }
    const oscToStop = oscNode;
    oscNode = null;
    gainNode = null;
    if (oscToStop) {
      setTimeout(() => {
        try {
          oscToStop.stop();
          oscToStop.disconnect();
        } catch {
          // ignore
        }
      }, 60);
    }

    smoothAccUp = null;
    hasSensorData = false;
    sensorErrorNote = '';
    emitState();
  }

  /**
   * 1-Click Level Flight Calibration: zeroes Pitch, Bank, and Slip/Skid Ball
   * to the phone's current 3D mounting angle & resets G min/max peaks.
   */
  function calibrateLevel() {
    const refUp = latestWorldUp || smoothAccUp;
    if (!refUp) return false;
    const screenAngle = getScreenOrientationDeg();
    calFrame = buildLevelCalibrationFrame(refUp, screenAngle);
    isUserCalibrated = true;
    saveCalibrationForOrientation(screenAngle, calFrame);

    if (smoothAccUp) {
      const curG = vecLen(smoothAccUp) / STANDARD_GRAVITY;
      gMin = curG;
      gMax = curG;
    }
    emitState();
    emitReadouts(true);
    return true;
  }

  function setExpanded(nextExpanded) {
    if (!active) return;
    expanded = Boolean(nextExpanded);
    emitState();
    if (expanded) emitReadouts(true);
  }

  function setAudioEnabled(nextAudio) {
    audioEnabled = Boolean(nextAudio);
    if (audioEnabled && audioCtx) {
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
      playChirp(audioCtx);
    } else if (!audioEnabled && gainNode && audioCtx) {
      gainNode.gain.setTargetAtTime(0, audioCtx.currentTime, 0.02);
    }
    emitState();
  }

  function resumeAudioIfNeeded() {
    if (active && audioEnabled && audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
  }

  function onGpsFix({ coords, headingDeg, timestamp }) {
    const vsiMps = vsiTracker.pushFix(
      coords.altitude,
      timestamp || Date.now(),
      coords.altitudeAccuracy
    );
    gpsSnap = {
      active: true,
      speedMps: Number.isFinite(coords.speed) ? coords.speed : null,
      trackDeg: Number.isFinite(headingDeg) ? headingDeg : null,
      altitudeM: Number.isFinite(coords.altitude) ? coords.altitude : null,
      vsiMps
    };
    if (active) emitReadouts(true);
  }

  function onGpsStopped() {
    vsiTracker.reset();
    gpsSnap = {
      active: false,
      speedMps: null,
      trackDeg: null,
      altitudeM: null,
      vsiMps: null
    };
    if (active) emitReadouts(true);
  }

  return {
    start,
    stop,
    calibrateLevel,
    setExpanded,
    setAudioEnabled,
    resumeAudioIfNeeded,
    onGpsFix,
    onGpsStopped,
    isActive: () => active,
    isExpanded: () => expanded,
    isAudioEnabled: () => audioEnabled
  };
}
