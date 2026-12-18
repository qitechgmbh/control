import { ControlCard } from "@/control/ControlCard";
import { Page } from "@/components/layout/Page";
import React, { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { ControlGrid } from "@/control/ControlGrid";
import {
  SelectionGroup,
  SelectionGroupBoolean,
} from "@/control/SelectionGroup";
import { HeatingZone } from "../HeatingZone";
import { MinExtrusionTemperatureDialog } from "../MinExtrusionTemperatureDialog";
import {
  ColdZone,
  ExtrusionZone,
  getColdZones,
  isBelowTarget,
} from "../minExtrusionTemperature";
import { Label } from "@/control/Label";
import { EditValue } from "@/control/EditValue";
import { roundToDecimals } from "@/lib/decimal";
import { useExtruder3 } from "./useExtruder";
import { TimeSeriesValueNumeric } from "@/control/TimeSeriesValue";
import { StatusBadge } from "@/control/StatusBadge";
import { extruder3Route } from "@/routes/routes";
import { Mode } from "./extruder3Namespace";

export function Extruder3ControlPage() {
  const {
    state,
    defaultState,
    nozzleTemperature,
    nozzlePower,
    frontTemperature,
    frontPower,
    backTemperature,
    backPower,
    middleTemperature,
    middlePower,
    pressure,

    motorScrewRpm,
    motorPower,
    motorCurrent,
    totalEnergyKWh,
    combinedPower,

    setExtruderMode,
    setBackHeatingTemperature,
    setFrontHeatingTemperature,
    setMiddleHeatingTemperature,
    setNozzleHeatingTemperature,
    setInverterRegulation,
    setInverterTargetPressure,
    setInverterTargetRpm,

    isLoading,
    isDisabled,
  } = useExtruder3();

  const navigate = useNavigate();
  const { serial } = extruder3Route.useParams();
  const [coldZones, setColdZones] = useState<ColdZone[] | null>(null);

  const settings = state?.extruder_settings_state;
  const minTemperature = settings?.min_extrusion_temperature ?? 0;

  const heating = state?.heating_states;
  const zones: ExtrusionZone[] = [
    {
      title: "Front",
      heatingState: heating?.front,
      temperature: frontTemperature,
    },
    {
      title: "Middle",
      heatingState: heating?.middle,
      temperature: middleTemperature,
    },
    {
      title: "Back",
      heatingState: heating?.back,
      temperature: backTemperature,
    },
    ...(settings?.nozzle_temperature_target_enabled
      ? [
          {
            title: "Nozzle",
            heatingState: heating?.nozzle,
            temperature: nozzleTemperature,
          },
        ]
      : []),
  ];

  const isExtruding = state?.mode_state.mode === "Extrude";
  const blockingZones = isExtruding ? [] : getColdZones(zones, minTemperature);
  // Below the minimum, the dialog explains why extruding is not possible at all
  const needsConfirmation =
    !isExtruding && blockingZones.length === 0 && isBelowTarget(zones);

  const changeMode = (mode: Mode) => {
    if (mode === "Extrude" && blockingZones.length > 0) {
      setColdZones(blockingZones);
      return;
    }

    setExtruderMode(mode);
  };

  return (
    <Page>
      <ControlGrid>
        <HeatingZone
          title={"Heating Front"}
          heatingState={state?.heating_states.front}
          heatingTimeSeries={frontTemperature}
          heatingPower={frontPower}
          onChangeTargetTemp={setFrontHeatingTemperature}
          min={0}
          max={300}
          targetTemperatureEnabled={true}
        />
        <HeatingZone
          title={"Heating Middle"}
          heatingState={state?.heating_states.middle}
          heatingTimeSeries={middleTemperature}
          heatingPower={middlePower}
          onChangeTargetTemp={setMiddleHeatingTemperature}
          min={0}
          max={300}
          targetTemperatureEnabled={true}
        />
        <HeatingZone
          title={"Heating Back"}
          heatingState={state?.heating_states.back}
          heatingTimeSeries={backTemperature}
          heatingPower={backPower}
          onChangeTargetTemp={setBackHeatingTemperature}
          min={0}
          max={300}
          targetTemperatureEnabled={true}
        />
        <HeatingZone
          title={"Heating Nozzle"}
          heatingState={state?.heating_states.nozzle}
          heatingTimeSeries={nozzleTemperature}
          heatingPower={nozzlePower}
          onChangeTargetTemp={setNozzleHeatingTemperature}
          min={0}
          max={300}
          targetTemperatureEnabled={
            state?.extruder_settings_state.nozzle_temperature_target_enabled ??
            true
          }
        />
        <ControlCard className="bg-red" title="Screw Drive">
          {state?.inverter_status_state.overload_warning == true ? (
            <StatusBadge variant="error">
              Inverter is overloaded! Please check the extruder and reduce load
              if necessary.
            </StatusBadge>
          ) : state?.inverter_status_state.fault_occurence == true ? (
            <StatusBadge variant="error">
              Inverter encountered an error! Press the restart button in Config.
              If the issue persists, activate the extruder emergency stop to
              reset the inverter.
            </StatusBadge>
          ) : state?.inverter_status_state.running == true &&
            state.inverter_status_state.fault_occurence == false ? (
            <StatusBadge variant="success">Running</StatusBadge>
          ) : null}
          {state?.inverter_status_state.running == false &&
            state.inverter_status_state.fault_occurence == false && (
              <StatusBadge variant="success">Healthy</StatusBadge>
            )}

          <Label label="Regulation">
            <SelectionGroupBoolean
              value={state?.regulation_state.uses_rpm}
              optionTrue={{ children: "RPM" }}
              optionFalse={{ children: "Pressure" }}
              onChange={setInverterRegulation}
              disabled={isDisabled}
              loading={isLoading}
            />
          </Label>
          <div className="flex flex-row flex-wrap gap-4">
            <Label label="Target Output RPM">
              <EditValue
                value={state?.screw_state.target_rpm}
                defaultValue={defaultState?.screw_state.target_rpm}
                unit="rpm"
                title="Target Output RPM"
                min={0}
                max={100}
                renderValue={(value) => roundToDecimals(value, 0)}
                onChange={setInverterTargetRpm}
              />
            </Label>
            <Label label="Target Pressure">
              <EditValue
                value={state?.pressure_state.target_bar}
                defaultValue={defaultState?.pressure_state.target_bar}
                unit="bar"
                title="Target Pressure"
                min={0.0}
                max={270.0}
                renderValue={(value) => roundToDecimals(value, 0)}
                onChange={setInverterTargetPressure}
              />
            </Label>
          </div>
          <div className="flex flex-row flex-wrap gap-4">
            <TimeSeriesValueNumeric
              label="Rpm"
              unit="rpm"
              renderValue={(value) => roundToDecimals(value, 1)}
              timeseries={motorScrewRpm}
            />

            {state?.pressure_state?.wiring_error && (
              <StatusBadge variant="error">
                Cant Measure Pressure! Check Pressure Sensor Wiring!
              </StatusBadge>
            )}
            <TimeSeriesValueNumeric
              label="Pressure"
              unit="bar"
              renderValue={(value) => roundToDecimals(value, 1)}
              timeseries={pressure}
            />
          </div>
        </ControlCard>

        <ControlCard className="bg-red" title="Mode">
          <SelectionGroup<"Standby" | "Heat" | "Extrude">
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
              Heat: {
                children: "Heat",
                icon: "lu:Flame",
                isActiveClassName: "bg-green-600",
                className: "h-full",
              },
              Extrude: {
                children: "Extrude",
                icon: "lu:ArrowBigLeftDash",
                isActiveClassName: "bg-green-600",
                className: "h-full",
                confirmation: needsConfirmation
                  ? "Temperature is below the target. Are you sure you want to extrude?"
                  : undefined,
              },
            }}
            onChange={changeMode}
            disabled={isDisabled}
            loading={isLoading}
          />
        </ControlCard>

        <ControlCard className="bg-blue" title="Power Consumption">
          <TimeSeriesValueNumeric
            label="Total Power"
            unit="W"
            renderValue={(value) => roundToDecimals(value, 0)}
            timeseries={combinedPower}
          />
          <TimeSeriesValueNumeric
            label="Motor Power"
            unit="W"
            renderValue={(value) => roundToDecimals(value, 0)}
            timeseries={motorPower}
          />
          <TimeSeriesValueNumeric
            label="Motor Current"
            unit="A"
            renderValue={(value) => roundToDecimals(value, 1)}
            timeseries={motorCurrent}
          />
          <TimeSeriesValueNumeric
            label="Total Energy Consumption"
            unit="kWh"
            renderValue={(value) => roundToDecimals(value, 3)}
            timeseries={totalEnergyKWh}
          />
        </ControlCard>
      </ControlGrid>
      <MinExtrusionTemperatureDialog
        coldZones={coldZones}
        minTemperature={minTemperature}
        onClose={() => setColdZones(null)}
        onOpenSettings={() =>
          navigate({
            to: "/_sidebar/machines/extruder3/$serial/settings",
            params: { serial },
          })
        }
      />
    </Page>
  );
}
