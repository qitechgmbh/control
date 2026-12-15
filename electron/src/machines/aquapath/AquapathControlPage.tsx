import { ControlCard } from "@/control/ControlCard";
import { Page } from "@/components/layout/Page";
import React from "react";
import { ControlGrid } from "@/control/ControlGrid";
import { TimeSeriesValueNumeric } from "@/control/TimeSeriesValue";
import { useAquapath } from "./useAquapath";
import { SelectionGroup } from "@/control/SelectionGroup";
import { EditValue } from "@/control/EditValue";
import { Badge } from "@/components/ui/badge";
import { Icon } from "@/components/icons/Icon";
import { Label } from "@/control/Label";
import { roundToDecimals } from "@/lib/decimal";
import { TimeSeries } from "@/lib/timeseries";
import { AquapathVariant } from "./variants";

export function AquapathControlPage({ variant }: { variant: AquapathVariant }) {
  const {
    state,
    defaultState,
    left_flow,
    right_flow,
    left_temperature,
    right_temperature,
    left_power,
    right_power,
    combinedPower,
    totalEnergyKWh,
    left_heating,
    right_heating,
    left_revolutions,
    right_revolutions,
    left_pump_cooldown_active,
    right_pump_cooldown_active,
    left_pump_cooldown_remaining,
    right_pump_cooldown_remaining,
    left_heating_startup_wait_active,
    right_heating_startup_wait_active,
    left_heating_startup_wait_remaining,
    right_heating_startup_wait_remaining,
    setAquapathMode,
    setLeftTemperature,
    setRightTemperature,
    setLeftFlow,
    setRightFlow,
  } = useAquapath(variant);
  const minSettableTemperature = state?.ambient_temperature_calibration ?? 22;

  return (
    <Page>
      <ControlGrid columns={2}>
        <ReservoirCard
          title="Left Reservoir"
          canHeat={variant.leftCanHeat}
          minSettableTemperature={minSettableTemperature}
          targetTemperature={state?.temperature_states.left.target_temperature}
          defaultTargetTemperature={
            defaultState?.temperature_states.left.target_temperature
          }
          maxRevolutions={state?.fan_states.left.max_revolutions ?? 100}
          shouldFlow={state?.flow_states.left.should_flow ?? false}
          flow={left_flow}
          temperature={left_temperature}
          revolutions={left_revolutions}
          power={left_power}
          heating={left_heating}
          pumpCooldownActive={left_pump_cooldown_active}
          pumpCooldownRemaining={left_pump_cooldown_remaining}
          heatingStartupWaitActive={left_heating_startup_wait_active}
          heatingStartupWaitRemaining={left_heating_startup_wait_remaining}
          setTargetTemperature={setLeftTemperature}
          setFlow={setLeftFlow}
        />

        <ReservoirCard
          title="Right Reservoir"
          canHeat
          minSettableTemperature={minSettableTemperature}
          targetTemperature={state?.temperature_states.right.target_temperature}
          defaultTargetTemperature={
            defaultState?.temperature_states.right.target_temperature
          }
          maxRevolutions={state?.fan_states.right.max_revolutions ?? 100}
          shouldFlow={state?.flow_states.right.should_flow ?? false}
          flow={right_flow}
          temperature={right_temperature}
          revolutions={right_revolutions}
          power={right_power}
          heating={right_heating}
          pumpCooldownActive={right_pump_cooldown_active}
          pumpCooldownRemaining={right_pump_cooldown_remaining}
          heatingStartupWaitActive={right_heating_startup_wait_active}
          heatingStartupWaitRemaining={right_heating_startup_wait_remaining}
          setTargetTemperature={setRightTemperature}
          setFlow={setRightFlow}
        />

        <ControlCard className="bg-red" title="Mode">
          <SelectionGroup<"Standby" | "Auto">
            value={state?.mode_state.mode}
            orientation="vertical"
            className="grid h-full grid-cols-2 gap-2"
            options={{
              Standby: {
                children: "Standby",
                icon: "lu:CirclePause",
                isActiveClassName: "bg-green-600",
                className: "h-full",
              },
              Auto: {
                children: "Auto",
                icon: "lu:CirclePlay",
                isActiveClassName: "bg-green-600",
                className: "h-full",
              },
            }}
            onChange={(value) => setAquapathMode(value)}
          />
        </ControlCard>

        <ControlCard className="bg-blue" title="Heating Power Consumption">
          <TimeSeriesValueNumeric
            label="Total Power"
            unit="W"
            renderValue={(value) => roundToDecimals(value, 0)}
            timeseries={combinedPower}
          />
          <TimeSeriesValueNumeric
            label="Total Energy Consumption"
            unit="kWh"
            renderValue={(value) => roundToDecimals(value, 3)}
            timeseries={totalEnergyKWh}
          />
        </ControlCard>
      </ControlGrid>
    </Page>
  );
}

type ReservoirCardProps = {
  title: string;
  /** False for a cool-only reservoir: no heater badge, wattage or heating delay. */
  canHeat: boolean;
  minSettableTemperature: number;
  targetTemperature: number | undefined;
  defaultTargetTemperature: number | undefined;
  maxRevolutions: number;
  shouldFlow: boolean;
  flow: TimeSeries;
  temperature: TimeSeries;
  revolutions: TimeSeries;
  power: TimeSeries;
  heating: boolean;
  pumpCooldownActive: boolean;
  pumpCooldownRemaining: number;
  heatingStartupWaitActive: boolean;
  heatingStartupWaitRemaining: number;
  setTargetTemperature: (temperature: number) => void;
  setFlow: (flow: boolean) => void;
};

function ReservoirCard({
  title,
  canHeat,
  minSettableTemperature,
  targetTemperature,
  defaultTargetTemperature,
  maxRevolutions,
  shouldFlow,
  flow,
  temperature,
  revolutions,
  power,
  heating,
  pumpCooldownActive,
  pumpCooldownRemaining,
  heatingStartupWaitActive,
  heatingStartupWaitRemaining,
  setTargetTemperature,
  setFlow,
}: ReservoirCardProps) {
  const fanOn = (revolutions.current?.value ?? 0) > 0;
  const heatingStartupWait = canHeat && heatingStartupWaitActive;
  const thermalDelayRemaining = pumpCooldownActive
    ? pumpCooldownRemaining
    : heatingStartupWaitRemaining;
  const targetLabel = canHeat
    ? "Set Target Temperature"
    : "Cool To Temperature";

  return (
    <ControlCard title={title}>
      <div className="grid min-w-0 grid-rows-5 gap-4 overflow-hidden">
        <div className="flex flex-row">
          <TimeSeriesValueNumeric
            label="Flow"
            unit="l/min"
            timeseries={flow}
            renderValue={(value) => value.toFixed(1)}
          />
        </div>

        <div className="flex flex-row">
          <TimeSeriesValueNumeric
            label="Temperature"
            unit="C"
            timeseries={temperature}
            renderValue={(value) => value.toFixed(1)}
          />
        </div>

        <div className="flex flex-row items-end gap-4">
          <Label label={targetLabel}>
            <EditValue
              title={targetLabel}
              min={minSettableTemperature}
              value={targetTemperature ?? 0}
              max={80}
              unit="C"
              step={1}
              renderValue={(value) => value.toFixed(1)}
              onChange={(val) => {
                setTargetTemperature(Math.max(val, minSettableTemperature));
              }}
              defaultValue={defaultTargetTemperature}
            />
          </Label>

          {canHeat && heating && (
            <Badge
              variant="default"
              className="h-18 min-w-28 justify-center self-end border-transparent bg-red-500 px-4 text-base text-white [&>svg]:size-5"
            >
              <Icon name="lu:Flame" className="size-5" />
              Heating
            </Badge>
          )}

          {fanOn && (
            <Badge
              variant="secondary"
              className="h-18 min-w-28 justify-center self-end border-transparent bg-sky-100 px-4 text-base text-sky-800 [&>svg]:size-5"
            >
              <Icon name="lu:Fan" className="size-5" />
              Cooling
            </Badge>
          )}

          {(pumpCooldownActive || heatingStartupWait) && (
            <Badge
              variant="secondary"
              className="h-18 min-w-40 justify-center self-end border-transparent bg-cyan-100 px-4 text-base text-cyan-900 [&>svg]:size-5"
            >
              <Icon name="lu:WavesHorizontal" className="size-5" />
              {`Thermal Delay ${Math.max(thermalDelayRemaining, 0).toFixed(1)}s`}
            </Badge>
          )}
        </div>

        <div className="flex flex-row">
          <TimeSeriesValueNumeric
            label="Revolution Speed"
            unit="%"
            timeseries={revolutions}
            renderValue={(value) =>
              ((value / Math.max(maxRevolutions, 1)) * 100).toFixed(1)
            }
          />
        </div>

        {canHeat && (
          <div className="flex flex-row">
            <TimeSeriesValueNumeric
              label="Heating Wattage"
              unit="W"
              timeseries={power}
              renderValue={(value) => roundToDecimals(value, 0)}
            />
          </div>
        )}

        <div className="flex flex-row">
          <Label label="Pump">
            <SelectionGroup<"On" | "Off">
              value={shouldFlow ? "On" : "Off"}
              orientation="vertical"
              className="grid h-full grid-cols-2 gap-2"
              options={{
                Off: {
                  children: "Off",
                  icon: "lu:CirclePause",
                  isActiveClassName: "bg-green-600",
                  className: "h-full",
                },
                On: {
                  children: "On",
                  icon: "lu:CirclePlay",
                  isActiveClassName: "bg-green-600",
                  className: "h-full",
                },
              }}
              onChange={(value) => {
                setFlow(value == "On");
              }}
            />
          </Label>
        </div>
      </div>
    </ControlCard>
  );
}
