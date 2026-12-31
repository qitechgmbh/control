import React from "react";
import { useWinder2 } from "./useWinder";
import { winder2 } from "@/machines/properties";
import { getWinder2AdaptivePullerSpeed } from "./winder2Config";

import { PresetsPage } from "@/components/preset/PresetsPage";
import { Preset } from "@/lib/preset/preset";
import {
  pullerStateSchema,
  spoolSpeedControllerStateSchema,
} from "./winder2Namespace";
import { getPresetPullerTargetSpeed } from "./pullerSpeed";
import { z } from "zod";
import {
  PresetPreviewEntries,
  previewSeparator,
} from "@/components/preset/PresetPreviewTable";

const winder2PresetDataSchema = z
  .object({
    traverse_state: z
      .object({
        limit_inner: z.number(),
        limit_outer: z.number(),
        step_size: z.number(),
        padding: z.number(),
        edge_dwell_revolutions: z.number(),
        start_dwell_revolutions: z.number(),
        laserpointer: z.boolean(),
      })
      .partial(),
    puller_state: pullerStateSchema.partial(),
    spool_speed_controller_state: spoolSpeedControllerStateSchema.partial(),
  })
  .partial();

type Winder2 = z.infer<typeof winder2PresetDataSchema>;

const schemas = new Map([[1, winder2PresetDataSchema]]);

const previewEntries: PresetPreviewEntries<Winder2> = [
  {
    name: "Inner Traverse Limit",
    unit: "mm",
    renderValue: (data: Winder2) =>
      data.traverse_state?.limit_inner?.toFixed(1) ?? "N/A",
  },
  {
    name: "Outer Traverse Limit",
    unit: "mm",
    renderValue: (data: Winder2) =>
      data?.traverse_state?.limit_outer?.toFixed(1) ?? "N/A",
  },
  {
    name: "Traverse Step Size",
    unit: "mm",
    renderValue: (data: Winder2) =>
      data?.traverse_state?.step_size?.toFixed(1) ?? "N/A",
  },
  {
    name: "Traverse Padding",
    unit: "mm",
    renderValue: (data: Winder2) => data?.traverse_state?.padding?.toFixed(1),
  },
  {
    name: "Traverse Edge Dwell",
    unit: "rev",
    renderValue: (data: Winder2) =>
      data?.traverse_state?.edge_dwell_revolutions?.toFixed(1) ?? "N/A",
  },
  {
    name: "Traverse Start Dwell",
    unit: "rev",
    renderValue: (data: Winder2) =>
      data?.traverse_state?.start_dwell_revolutions?.toFixed(1) ?? "N/A",
  },
  previewSeparator,
  {
    name: "Puller Regulation",
    renderValue: (data: Winder2) => data?.puller_state?.regulation,
  },
  {
    name: "Puller Direction",
    renderValue: (data: Winder2) =>
      data.puller_state?.forward ? "Forward" : "Backward",
  },
  {
    name: "Puller Gear Ratio",
    renderValue: (data: Winder2) => {
      const ratio = data.puller_state?.gear_ratio;
      if (ratio === "OneToOne") return "1:1";
      if (ratio === "OneToFive") return "1:5";
      if (ratio === "OneToTen") return "1:10";
      return "N/A";
    },
  },
  {
    name: "Puller Fixed Algorithm Base Speed",
    unit: "m/min",
    renderValue: (data: Winder2) => data.puller_state?.target_speed?.toFixed(2),
  },
  {
    name: "Puller Adaptive Max Speed Change",
    unit: "%",
    renderValue: (data: Winder2) =>
      data.puller_state?.adaptive_speed_delta_max?.toFixed(1),
  },
  {
    name: "Puller Adaptive Adjustment Interval",
    unit: "m",
    renderValue: (data: Winder2) =>
      data.puller_state?.adaptive_adjustment_distance?.toFixed(1),
  },
  {
    name: "Puller Adaptive Step Size",
    unit: "%",
    renderValue: (data: Winder2) =>
      data.puller_state?.adaptive_change_per_step?.toFixed(1),
  },
  previewSeparator,
  {
    name: "Spool Regulation",
    renderValue: (data: Winder2) =>
      data.spool_speed_controller_state?.regulation_mode,
  },
  {
    name: "Spool Direction",
    renderValue: (data: Winder2) =>
      data.spool_speed_controller_state?.forward ? "Forward" : "Reverse",
  },
  {
    name: "Spool Min Speed",
    unit: "rpm",
    renderValue: (data: Winder2) =>
      data.spool_speed_controller_state?.minmax_min_speed?.toFixed(2),
  },
  {
    name: "Spool Max Speed",
    unit: "rpm",
    renderValue: (data: Winder2) =>
      data.spool_speed_controller_state?.minmax_max_speed?.toFixed(2),
  },
  previewSeparator,
  {
    name: "Adaptive Spool Tension Target",
    renderValue: (data: Winder2) =>
      data.spool_speed_controller_state?.adaptive_tension_target?.toFixed(2),
  },
  {
    name: "Adaptive Spool Learning Rate",
    renderValue: (data: Winder2) =>
      data.spool_speed_controller_state?.adaptive_radius_learning_rate?.toFixed(
        2,
      ),
  },
  {
    name: "Adaptive Spool Max Speed Multiplier",
    renderValue: (data: Winder2) =>
      data.spool_speed_controller_state?.adaptive_max_speed_multiplier?.toFixed(
        1,
      ),
  },
  {
    name: "Adaptive Spool Acceleration Factor",
    renderValue: (data: Winder2) =>
      data.spool_speed_controller_state?.adaptive_acceleration_factor?.toFixed(
        2,
      ),
  },
  {
    name: "Adaptive Spool Deaccel. Urgency",
    renderValue: (data: Winder2) =>
      data.spool_speed_controller_state?.adaptive_deacceleration_urgency_multiplier?.toFixed(
        1,
      ),
  },
];

export function Winder2PresetsPage() {
  const {
    state,
    defaultState,

    setTraverseStepSize,
    setTraversePadding,
    setTraverseEdgeDwellRevolutions,
    setTraverseStartDwellRevolutions,
    setTraverseLimitInner,
    setTraverseLimitOuter,

    setPullerRegulationMode,
    setPullerForward,
    setPullerTargetSpeed,
    setPullerGearRatio,

    setSpoolRegulationMode,
    setSpoolForward,

    setSpoolMinMaxMinSpeed,
    setSpoolMinMaxMaxSpeed,

    setSpoolAdaptiveTensionTarget,
    setSpoolAdaptiveRadiusLearningRate,
    setSpoolAdaptiveMaxSpeedMultiplier,
    setSpoolAdaptiveAccelerationFactor,
    setSpoolAdaptiveDeaccelerationUrgencyMultiplier,

    enableTraverseLaserpointer,
  } = useWinder2();

  const applyPreset = (preset: Preset<Winder2>) => {
    setTraverseLimitInner(preset.data?.traverse_state?.limit_inner ?? 22);
    setTraverseLimitOuter(preset.data?.traverse_state?.limit_outer ?? 92);
    setTraverseStepSize(preset.data?.traverse_state?.step_size ?? 1.75);
    setTraversePadding(preset.data?.traverse_state?.padding ?? 0.88);
    setTraverseEdgeDwellRevolutions(
      preset.data?.traverse_state?.edge_dwell_revolutions ?? 2,
    );
    setTraverseStartDwellRevolutions(
      preset.data?.traverse_state?.start_dwell_revolutions ?? 1,
    );

    const presetRegulation = preset.data?.puller_state?.regulation ?? "Speed";
    const adaptivePullerEnabled = getWinder2AdaptivePullerSpeed();
    setPullerRegulationMode(
      presetRegulation === "Diameter" && !adaptivePullerEnabled
        ? "Speed"
        : presetRegulation,
    );
    setPullerForward(preset.data?.puller_state?.forward ?? true);
    const presetGearRatio = preset.data?.puller_state?.gear_ratio ?? "OneToOne";
    const targetSpeed = getPresetPullerTargetSpeed(
      preset.data?.puller_state?.target_speed ?? 1.0,
      presetGearRatio,
      state?.puller_state?.gear_ratio,
      state?.mode_state?.mode,
    );
    setPullerTargetSpeed(targetSpeed);
    setPullerGearRatio(presetGearRatio, targetSpeed);
    // setPullerTargetDiameter(preset.data?.puller_state?.target_diameter ?? 1.75);

    setSpoolRegulationMode(
      preset.data?.spool_speed_controller_state?.regulation_mode ?? "MinMax",
    );
    setSpoolForward(preset.data?.spool_speed_controller_state?.forward ?? true);
    setSpoolMinMaxMinSpeed(
      preset.data?.spool_speed_controller_state?.minmax_min_speed ?? 0,
    );
    setSpoolMinMaxMaxSpeed(
      preset.data?.spool_speed_controller_state?.minmax_max_speed ?? 150.0,
    );

    // TODO: still not implemented in backend
    // setSpoolAdaptiveTensionTarget(
    //   preset.data?.spool_speed_controller_state?.adaptive_tension_target ?? 0.7,
    // );
    // setSpoolAdaptiveRadiusLearningRate(
    //   preset.data?.spool_speed_controller_state
    //     ?.adaptive_radius_learning_rate ?? 0.5,
    // );
    // setSpoolAdaptiveMaxSpeedMultiplier(
    //   preset.data?.spool_speed_controller_state
    //     ?.adaptive_max_speed_multiplier ?? 4,
    // );
    // setSpoolAdaptiveAccelerationFactor(
    //   preset.data?.spool_speed_controller_state?.adaptive_acceleration_factor ??
    //     0.2,
    // );
    // setSpoolAdaptiveDeaccelerationUrgencyMultiplier(
    //   preset.data?.spool_speed_controller_state
    //     ?.adaptive_deacceleration_urgency_multiplier ?? 15.0,
    // );

    enableTraverseLaserpointer(
      preset.data?.traverse_state?.laserpointer ?? false,
    );
  };

  // The reference laser is an assignment on this installation, not a setting: applying a
  // preset never changes it, so it must not count as a property the preset lacks.
  const toPullerPreset = (
    puller: NonNullable<typeof state>["puller_state"] | undefined,
  ): Winder2["puller_state"] => {
    if (!puller) return {};
    const { adaptive_reference_machine: _, ...settings } = puller;
    return settings;
  };

  const toPresetData = (s: typeof state): Winder2 => ({
    traverse_state: {
      limit_inner: s?.traverse_state?.limit_inner,
      limit_outer: s?.traverse_state?.limit_outer,
      step_size: s?.traverse_state?.step_size,
      padding: s?.traverse_state?.padding,
      edge_dwell_revolutions: s?.traverse_state?.edge_dwell_revolutions,
      start_dwell_revolutions: s?.traverse_state?.start_dwell_revolutions,
      laserpointer: s?.traverse_state?.laserpointer,
    },
    puller_state: toPullerPreset(s?.puller_state),
    spool_speed_controller_state: s?.spool_speed_controller_state ?? {},
  });

  return (
    <PresetsPage
      machine_identification={winder2.machine_identification}
      currentState={state ? toPresetData(state) : undefined}
      schemas={schemas}
      schemaVersion={1}
      defaultState={defaultState ? toPresetData(defaultState) : undefined}
      applyPreset={applyPreset}
      previewEntries={previewEntries}
    />
  );
}
