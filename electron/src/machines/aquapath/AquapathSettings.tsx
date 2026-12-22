import { Page } from "@/components/layout/Page";
import { ControlCard } from "@/control/ControlCard";
import { ControlGrid } from "@/control/ControlGrid";
import { EditValue } from "@/control/EditValue";
import { Label } from "@/control/Label";
import { useAquapath } from "./useAquapath";
import React from "react";
import { Button } from "@/components/ui/button";
import { AquapathVariant } from "./variants";

const DEFAULT_HEATING_TOLERANCE_C = 0.4;
const DEFAULT_COOLING_TOLERANCE_C = 0.8;
const DEFAULT_PID_KP = 0.08;
const DEFAULT_PID_KI = 0.00005;
const DEFAULT_PID_KD = 0.0;

type StateData = NonNullable<ReturnType<typeof useAquapath>["state"]>;
type SideKey = "left" | "right";

/** Everything one reservoir's settings cards read and write. */
type SideSettings = {
  name: string;
  side: SideKey;
  canHeat: boolean;
  setMaxRevolutions: (value: number) => void;
  setHeatingTolerance: (value: number) => void;
  setCoolingTolerance: (value: number) => void;
  setThermalFlowSettleDuration: (value: number) => void;
  setPumpCooldownMinTemperature: (value: number) => void;
  setPidKp: (value: number) => void;
  setPidKi: (value: number) => void;
  setPidKd: (value: number) => void;
};

export function AquapathSettingsPage({
  variant,
}: {
  variant: AquapathVariant;
}) {
  const aquapath = useAquapath(variant);
  const { state, setAmbientTemperatureCalibration } = aquapath;

  const left: SideSettings = {
    name: "Left Reservoir",
    side: "left",
    canHeat: variant.leftCanHeat,
    setMaxRevolutions: aquapath.setLeftRevolutions,
    setHeatingTolerance: aquapath.setLeftHeatingTolerance,
    setCoolingTolerance: aquapath.setLeftCoolingTolerance,
    setThermalFlowSettleDuration: aquapath.setLeftThermalFlowSettleDuration,
    setPumpCooldownMinTemperature: aquapath.setLeftPumpCooldownMinTemperature,
    setPidKp: aquapath.setLeftPidKp,
    setPidKi: aquapath.setLeftPidKi,
    setPidKd: aquapath.setLeftPidKd,
  };
  const right: SideSettings = {
    name: "Right Reservoir",
    side: "right",
    canHeat: true,
    setMaxRevolutions: aquapath.setRightRevolutions,
    setHeatingTolerance: aquapath.setRightHeatingTolerance,
    setCoolingTolerance: aquapath.setRightCoolingTolerance,
    setThermalFlowSettleDuration: aquapath.setRightThermalFlowSettleDuration,
    setPumpCooldownMinTemperature: aquapath.setRightPumpCooldownMinTemperature,
    setPidKp: aquapath.setRightPidKp,
    setPidKi: aquapath.setRightPidKi,
    setPidKd: aquapath.setRightPidKd,
  };

  const leftTemp = state?.temperature_states.left.temperature;
  const rightTemp = state?.temperature_states.right.temperature;
  const isStandby = state?.mode_state.mode === "Standby";
  const currentSensorAmbientCandidate =
    leftTemp != null && rightTemp != null
      ? Math.min(leftTemp, rightTemp)
      : undefined;
  const canApplySensorAmbient =
    currentSensorAmbientCandidate != null && currentSensorAmbientCandidate < 30;

  return (
    <Page>
      <ControlGrid columns={2}>
        <FanCard settings={left} state={state} />
        <FanCard settings={right} state={state} />

        <ControlCard title="Ambient Calibration">
          <Label label="Set Ambient Temperature">
            <EditValue
              title="Set Ambient Temperature"
              min={10}
              value={state?.ambient_temperature_calibration ?? 22}
              max={40}
              step={0.1}
              unit="C"
              renderValue={(value) => value.toFixed(1)}
              onChange={(val) => {
                setAmbientTemperatureCalibration(val);
              }}
            />
          </Label>
          <div className="mt-3 flex items-center gap-3">
            <Button
              type="button"
              size="sm"
              disabled={!canApplySensorAmbient}
              onClick={() => {
                if (currentSensorAmbientCandidate == null) return;
                setAmbientTemperatureCalibration(currentSensorAmbientCandidate);
              }}
            >
              Use Current Sensor Temp
            </Button>
            <span className="text-muted-foreground text-sm">
              Candidate:{" "}
              {currentSensorAmbientCandidate != null
                ? `${currentSensorAmbientCandidate.toFixed(1)} C`
                : "N/A"}
            </span>
          </div>
        </ControlCard>

        <ToleranceCard settings={left} state={state} />
        {/* Both thermal flow safety settings only guard the heater. */}
        {left.canHeat && (
          <ThermalSafetyCard
            settings={left}
            state={state}
            isStandby={isStandby}
          />
        )}
        <ToleranceCard settings={right} state={state} />
        <ThermalSafetyCard
          settings={right}
          state={state}
          isStandby={isStandby}
        />

        {left.canHeat && <PidCard settings={left} state={state} />}
        <PidCard settings={right} state={state} />
      </ControlGrid>
    </Page>
  );
}

type CardProps = { settings: SideSettings; state: StateData | undefined };

function FanCard({ settings, state }: CardProps) {
  return (
    <ControlCard title={`${settings.name} Fan Revolutions`}>
      <Label label="Set Max Revolution Speed">
        <EditValue
          title="Set Max Revolution Speed"
          min={0}
          value={state?.fan_states[settings.side].max_revolutions}
          max={100}
          unit="%"
          renderValue={(value) => value.toFixed(1)}
          onChange={settings.setMaxRevolutions}
        />
      </Label>
    </ControlCard>
  );
}

function ToleranceCard({ settings, state }: CardProps) {
  const tolerances = state?.tolerance_states[settings.side];
  return (
    <ControlCard
      title={
        settings.canHeat
          ? `${settings.name} Temperature Tolerances`
          : `${settings.name} Temperature Tolerance`
      }
    >
      {settings.canHeat && (
        <Label label="Set Heating Tolerance">
          <EditValue
            title="Set Heating Tolerance"
            min={0}
            value={tolerances?.heating}
            max={10}
            step={0.1}
            unit="C"
            renderValue={(value) => value.toFixed(1)}
            onChange={settings.setHeatingTolerance}
          />
        </Label>
      )}

      <Label label="Set Cooling Tolerance">
        <EditValue
          title="Set Cooling Tolerance"
          min={0}
          value={tolerances?.cooling}
          max={10}
          step={0.1}
          unit="C"
          renderValue={(value) => value.toFixed(1)}
          onChange={settings.setCoolingTolerance}
        />
      </Label>
      <div className="mt-3">
        <Button
          type="button"
          size="sm"
          onClick={() => {
            if (settings.canHeat) {
              settings.setHeatingTolerance(DEFAULT_HEATING_TOLERANCE_C);
            }
            settings.setCoolingTolerance(DEFAULT_COOLING_TOLERANCE_C);
          }}
        >
          Reset to Default
        </Button>
      </div>
    </ControlCard>
  );
}

function ThermalSafetyCard({
  settings,
  state,
  isStandby,
}: CardProps & { isStandby: boolean }) {
  const safety = state?.thermal_safety_states[settings.side];
  return (
    <ControlCard title={`${settings.name} Thermal Flow Safety`}>
      <Label label="Thermal Safety Delay">
        <EditValue
          title={`Set ${settings.name} Thermal Safety Delay`}
          min={0}
          value={safety?.thermal_delay}
          max={30}
          step={0.5}
          unit="s"
          renderValue={(value) => value.toFixed(1)}
          disabled={!isStandby}
          onChange={settings.setThermalFlowSettleDuration}
        />
      </Label>

      {!isStandby && (
        <p className="text-muted-foreground mt-3 text-sm">
          Thermal safety settings cannot be modified unless the controller is in
          standby.
        </p>
      )}

      <Label label="Pump Cooldown Min Temperature">
        <EditValue
          title={`Set ${settings.name} Pump Cooldown Min Temperature`}
          min={10}
          value={safety?.cooldown_min_temperature}
          max={80}
          step={0.5}
          unit="C"
          renderValue={(value) => value.toFixed(1)}
          disabled={!isStandby}
          onChange={settings.setPumpCooldownMinTemperature}
        />
      </Label>
    </ControlCard>
  );
}

function PidCard({ settings, state }: CardProps) {
  const pid = state?.pid_states[settings.side];
  const gains = [
    {
      key: "Kp",
      value: pid?.kp,
      set: settings.setPidKp,
      step: 0.01,
      digits: 2,
    },
    {
      key: "Ki",
      value: pid?.ki,
      set: settings.setPidKi,
      step: 0.00001,
      digits: 5,
    },
    {
      key: "Kd",
      value: pid?.kd,
      set: settings.setPidKd,
      step: 0.01,
      digits: 2,
    },
  ];
  return (
    <ControlCard title={`${settings.name} PID Settings`}>
      {gains.map((gain) => (
        <Label key={gain.key} label={`Set ${gain.key}`}>
          <EditValue
            title={`Set ${settings.name} ${gain.key}`}
            min={0}
            value={gain.value}
            max={5}
            step={gain.step}
            renderValue={(value) => value.toFixed(gain.digits)}
            onChange={gain.set}
          />
        </Label>
      ))}
      <div className="mt-3">
        <Button
          type="button"
          size="sm"
          onClick={() => {
            settings.setPidKp(DEFAULT_PID_KP);
            settings.setPidKi(DEFAULT_PID_KI);
            settings.setPidKd(DEFAULT_PID_KD);
          }}
        >
          Reset to Default
        </Button>
      </div>
    </ControlCard>
  );
}
