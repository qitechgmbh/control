import { toastError } from "@/components/feedback/Toast";
import { useMachineMutate as useMachineMutation } from "@/client/useClient";
import { useStateOptimistic } from "@/lib/useStateOptimistic";
import {
  machineIdentificationUnique,
  MachineIdentificationUnique,
} from "@/machines/types";
import { VENDOR_QITECH } from "@/machines/properties";
import { z } from "zod";
import {
  SpoolRegulationMode,
  StateEvent,
  useWinder2Namespace,
  modeSchema,
  Mode,
  spoolRegulationModeSchema,
  pullerRegulationSchema,
  PullerRegulation,
  SpoolAutomaticActionMode,
  spoolAutomaticActionModeSchema,
  gearRatioSchema,
  GearRatio,
} from "./winder2Namespace";
import { getPullerMaxTargetSpeed, isPullerRunningInMode } from "./pullerSpeed";
import { useEffect, useMemo } from "react";
import { produce } from "immer";
import { useMachines } from "@/client/useMachines";
import { useWinder2Machine } from "./winder2Context";

export function useWinder2() {
  const { machine, serial: serialString } = useWinder2Machine();

  // Memoize the machine identification to keep it stable between renders
  const machineIdentification: MachineIdentificationUnique = useMemo(() => {
    const serial = parseInt(serialString);

    if (isNaN(serial)) {
      toastError(
        "Invalid Serial Number",
        `"${serialString}" is not a valid serial number.`,
      );

      return {
        machine_identification: {
          vendor: 0,
          machine: 0,
        },
        serial: 0,
      };
    }

    return {
      machine_identification: machine.machine_identification,
      serial,
    };
  }, [machine, serialString]);

  const machine_identification_unique = machineIdentification;

  // Get consolidated state and live values from namespace
  const {
    state,
    defaultState,
    traversePosition,
    pullerSpeed,
    targetPullerSpeed,
    spoolRpm,
    tensionArmAngle,
    spoolProgress,
  } = useWinder2Namespace(machineIdentification);

  // Single optimistic state for all state management
  const stateOptimistic = useStateOptimistic<StateEvent>();

  // Update optimistic state when real state changes
  useEffect(() => {
    if (state) {
      stateOptimistic.setReal(state);
    }
  }, [state]);

  // Request functions for all operations
  const { request: requestTraverseGotoLimitInner } = useMachineMutation(
    z.literal("GotoTraverseLimitInner"),
  );
  const { request: requestTraverseGotoLimitOuter } = useMachineMutation(
    z.literal("GotoTraverseLimitOuter"),
  );
  const { request: requestTraverseGotoHome } = useMachineMutation(
    z.literal("GotoTraverseHome"),
  );
  const { request: requestSetLaserpointer } = useMachineMutation(
    z.object({ EnableTraverseLaserpointer: z.boolean() }),
  );
  const { request: requestModeSet } = useMachineMutation(
    z.object({ SetMode: modeSchema }),
  );
  const { request: requestTensionArmZero } = useMachineMutation(
    z.literal("ZeroTensionArmAngle"),
  );
  const { request: requestTraverseSetLimitInner } = useMachineMutation(
    z.object({ SetTraverseLimitInner: z.number() }),
  );
  const { request: requestTraverseSetLimitOuter } = useMachineMutation(
    z.object({ SetTraverseLimitOuter: z.number() }),
  );
  const { request: requestTraverseSetStepSize } = useMachineMutation(
    z.object({ SetTraverseStepSize: z.number() }),
  );
  const { request: requestTraverseSetPadding } = useMachineMutation(
    z.object({ SetTraversePadding: z.number() }),
  );
  const { request: requestTraverseSetEdgeDwellRevolutions } =
    useMachineMutation(
      z.object({ SetTraverseEdgeDwellRevolutions: z.number() }),
    );
  const { request: requestTraverseSetStartDwellRevolutions } =
    useMachineMutation(
      z.object({ SetTraverseStartDwellRevolutions: z.number() }),
    );
  const { request: requestPullerSetTargetSpeed } = useMachineMutation(
    z.object({ SetPullerTargetSpeed: z.number() }),
  );
  const { request: requestPullerSetRegulationMode } = useMachineMutation(
    z.object({
      SetPullerRegulationMode: pullerRegulationSchema,
    }),
  );
  const { request: requestPullerSetForward } = useMachineMutation(
    z.object({ SetPullerForward: z.boolean() }),
  );
  const { request: requestPullerSetGearRatio } = useMachineMutation(
    z.object({ SetPullerGearRatio: gearRatioSchema }),
  );
  const { request: requestSpoolSetRegulationMode } = useMachineMutation(
    z.object({ SetSpoolRegulationMode: spoolRegulationModeSchema }),
  );
  const { request: requestSpoolSetMinMaxMinSpeed } = useMachineMutation(
    z.object({ SetSpoolMinMaxMinSpeed: z.number() }),
  );
  const { request: requestSpoolSetMinMaxMaxSpeed } = useMachineMutation(
    z.object({ SetSpoolMinMaxMaxSpeed: z.number() }),
  );
  const { request: requestSpoolSetForward } = useMachineMutation(
    z.object({ SetSpoolForward: z.boolean() }),
  );
  const { request: requestSpoolSetAdaptiveTensionTarget } = useMachineMutation(
    z.object({ SetSpoolAdaptiveTensionTarget: z.number() }),
  );
  const { request: requestSpoolSetAdaptiveRadiusLearningRate } =
    useMachineMutation(
      z.object({ SetSpoolAdaptiveRadiusLearningRate: z.number() }),
    );
  const { request: requestSpoolSetAdaptiveMaxSpeedMultiplier } =
    useMachineMutation(
      z.object({ SetSpoolAdaptiveMaxSpeedMultiplier: z.number() }),
    );
  const { request: requestSpoolSetAdaptiveAccelerationFactor } =
    useMachineMutation(
      z.object({ SetSpoolAdaptiveAccelerationFactor: z.number() }),
    );
  const { request: requestSpoolSetAdaptiveDeaccelerationUrgencyMultiplier } =
    useMachineMutation(
      z.object({ SetSpoolAdaptiveDeaccelerationUrgencyMultiplier: z.number() }),
    );
  const { request: requestSpoolAutomaticRequiredMeters } = useMachineMutation(
    z.object({ SetSpoolAutomaticRequiredMeters: z.number() }),
  );
  const { request: requestSpoolResetProgress } = useMachineMutation(
    z.literal("ResetSpoolProgress"),
  );

  const { request: requestSpoolAutomaticAction } = useMachineMutation(
    z.object({ SetSpoolAutomaticAction: spoolAutomaticActionModeSchema }),
  );

  // Helper function for optimistic updates using produce
  const updateStateOptimistically = (
    producer: (current: StateEvent) => void,
    serverRequest: () => void,
  ) => {
    const currentState = stateOptimistic.value;
    if (currentState && !stateOptimistic.isOptimistic) {
      stateOptimistic.setOptimistic(produce(currentState, producer));
    }
    serverRequest();
  };

  // Action functions
  const zeroTensionArmAngle = () => {
    updateStateOptimistically(
      (current) => {
        current.data.tension_arm_state.zeroed = true;
      },
      () =>
        requestTensionArmZero({
          machine_identification_unique: machineIdentification,
          data: "ZeroTensionArmAngle",
        }),
    );
  };

  const setTraverseLimitInner = (limitInner: number) => {
    updateStateOptimistically(
      (current) => {
        current.data.traverse_state.limit_inner = limitInner;
      },
      () =>
        requestTraverseSetLimitInner({
          machine_identification_unique: machineIdentification,
          data: { SetTraverseLimitInner: limitInner },
        }),
    );
  };

  const setTraverseLimitOuter = (limitOuter: number) => {
    updateStateOptimistically(
      (current) => {
        current.data.traverse_state.limit_outer = limitOuter;
      },
      () =>
        requestTraverseSetLimitOuter({
          machine_identification_unique: machineIdentification,
          data: { SetTraverseLimitOuter: limitOuter },
        }),
    );
  };

  const gotoTraverseLimitInner = () => {
    updateStateOptimistically(
      (current) => {
        current.data.traverse_state.is_going_in = true;
      },
      () =>
        requestTraverseGotoLimitInner({
          machine_identification_unique: machineIdentification,
          data: "GotoTraverseLimitInner",
        }),
    );
  };

  const gotoTraverseLimitOuter = () => {
    updateStateOptimistically(
      (current) => {
        current.data.traverse_state.is_going_out = true;
      },
      () =>
        requestTraverseGotoLimitOuter({
          machine_identification_unique: machineIdentification,
          data: "GotoTraverseLimitOuter",
        }),
    );
  };

  const gotoTraverseHome = () => {
    updateStateOptimistically(
      (current) => {
        current.data.traverse_state.is_going_home = true;
      },
      () =>
        requestTraverseGotoHome({
          machine_identification_unique: machineIdentification,
          data: "GotoTraverseHome",
        }),
    );
  };

  const enableTraverseLaserpointer = (enabled: boolean) => {
    updateStateOptimistically(
      (current) => {
        current.data.traverse_state.laserpointer = enabled;
      },
      () =>
        requestSetLaserpointer({
          machine_identification_unique: machineIdentification,
          data: { EnableTraverseLaserpointer: enabled },
        }),
    );
  };

  const setMode = (mode: Mode) => {
    updateStateOptimistically(
      (current) => {
        current.data.mode_state.mode = mode;
      },
      () =>
        requestModeSet({
          machine_identification_unique: machineIdentification,
          data: { SetMode: mode },
        }),
    );
  };

  const setTraverseStepSize = (stepSize: number) => {
    updateStateOptimistically(
      (current) => {
        current.data.traverse_state.step_size = stepSize;
      },
      () =>
        requestTraverseSetStepSize({
          machine_identification_unique: machineIdentification,
          data: { SetTraverseStepSize: stepSize },
        }),
    );
  };

  const setTraversePadding = (padding: number) => {
    updateStateOptimistically(
      (current) => {
        current.data.traverse_state.padding = padding;
      },
      () =>
        requestTraverseSetPadding({
          machine_identification_unique: machineIdentification,
          data: { SetTraversePadding: padding },
        }),
    );
  };

  const setTraverseEdgeDwellRevolutions = (revolutions: number) => {
    updateStateOptimistically(
      (current) => {
        current.data.traverse_state.edge_dwell_revolutions = revolutions;
      },
      () =>
        requestTraverseSetEdgeDwellRevolutions({
          machine_identification_unique: machineIdentification,
          data: { SetTraverseEdgeDwellRevolutions: revolutions },
        }),
    );
  };

  const setTraverseStartDwellRevolutions = (revolutions: number) => {
    updateStateOptimistically(
      (current) => {
        current.data.traverse_state.start_dwell_revolutions = revolutions;
      },
      () =>
        requestTraverseSetStartDwellRevolutions({
          machine_identification_unique: machineIdentification,
          data: { SetTraverseStartDwellRevolutions: revolutions },
        }),
    );
  };

  const setPullerTargetSpeed = (targetSpeed: number) => {
    updateStateOptimistically(
      (current) => {
        current.data.puller_state.target_speed = targetSpeed;
      },
      () =>
        requestPullerSetTargetSpeed({
          machine_identification_unique: machineIdentification,
          data: { SetPullerTargetSpeed: targetSpeed },
        }),
    );
  };

  const setPullerRegulationMode = (regulationMode: PullerRegulation) => {
    updateStateOptimistically(
      (current) => {
        current.data.puller_state.regulation = regulationMode;
      },
      () =>
        requestPullerSetRegulationMode({
          machine_identification_unique: machineIdentification,
          data: { SetPullerRegulationMode: regulationMode },
        }),
    );
  };

  const mode = stateOptimistic.value?.data.mode_state.mode;
  const isWinding = mode === "Wind";
  const isPullerRunning = isPullerRunningInMode(mode);

  const setPullerForward = (forward: boolean) => {
    // The backend rejects every write to a locked setting, even an unchanged
    // one, which applying a preset always sends.
    if (isPullerRunning) {
      if (stateOptimistic.value?.data.puller_state.forward !== forward) {
        toastError(
          "Puller Direction Not Changed",
          "The puller direction can't be changed while the puller is running. Stop the puller first.",
        );
      }
      return;
    }

    updateStateOptimistically(
      (current) => {
        current.data.puller_state.forward = forward;
      },
      () =>
        requestPullerSetForward({
          machine_identification_unique: machineIdentification,
          data: { SetPullerForward: forward },
        }),
    );
  };

  // `targetSpeed` is the speed the new ratio will run with. Presets pass their
  // own, because the current state doesn't contain it yet.
  const setPullerGearRatio = (
    gearRatio: GearRatio,
    targetSpeed = stateOptimistic.value?.data.puller_state.target_speed ?? 0,
  ) => {
    if (isPullerRunning) {
      if (stateOptimistic.value?.data.puller_state.gear_ratio !== gearRatio) {
        toastError(
          "Gear Ratio Not Changed",
          "The gear ratio can't be changed while the puller is running. Stop the puller first.",
        );
      }
      return;
    }

    const maxTargetSpeed = getPullerMaxTargetSpeed(gearRatio);
    const exceedsMax = targetSpeed > maxTargetSpeed;

    updateStateOptimistically(
      (current) => {
        current.data.puller_state.gear_ratio = gearRatio;
        if (exceedsMax) {
          current.data.puller_state.target_speed = maxTargetSpeed;
        }
      },
      async () => {
        if (exceedsMax) {
          const res = await requestPullerSetTargetSpeed({
            machine_identification_unique: machineIdentification,
            data: { SetPullerTargetSpeed: maxTargetSpeed },
          });
          // Don't switch the ratio with a target speed it can't reach.
          if (!res.success) return;
        }
        await requestPullerSetGearRatio({
          machine_identification_unique: machineIdentification,
          data: { SetPullerGearRatio: gearRatio },
        });
      },
    );
  };

  const setSpoolAutomaticRequiredMeters = (meters: number) => {
    updateStateOptimistically(
      (current) => {
        current.data.spool_automatic_action_state.spool_required_meters =
          meters;
      },
      () =>
        requestSpoolAutomaticRequiredMeters({
          machine_identification_unique: machineIdentification,
          data: { SetSpoolAutomaticRequiredMeters: meters },
        }),
    );
  };

  const setSpoolAutomaticAction = (mode: SpoolAutomaticActionMode) => {
    updateStateOptimistically(
      (current) => {
        current.data.spool_automatic_action_state.spool_automatic_action_mode =
          mode;
      },
      () =>
        requestSpoolAutomaticAction({
          machine_identification_unique: machineIdentification,
          data: { SetSpoolAutomaticAction: mode },
        }),
    );
  };

  const resetSpoolProgress = () => {
    requestSpoolResetProgress({
      machine_identification_unique: machineIdentification,
      data: "ResetSpoolProgress",
    });
  };

  const setSpoolRegulationMode = (mode: SpoolRegulationMode) => {
    updateStateOptimistically(
      (current) => {
        current.data.spool_speed_controller_state.regulation_mode = mode;
      },
      () =>
        requestSpoolSetRegulationMode({
          machine_identification_unique: machineIdentification,
          data: { SetSpoolRegulationMode: mode },
        }),
    );
  };

  const setSpoolMinMaxMinSpeed = (speed: number) => {
    updateStateOptimistically(
      (current) => {
        current.data.spool_speed_controller_state.minmax_min_speed = speed;
      },
      () =>
        requestSpoolSetMinMaxMinSpeed({
          machine_identification_unique: machineIdentification,
          data: { SetSpoolMinMaxMinSpeed: speed },
        }),
    );
  };

  const setSpoolMinMaxMaxSpeed = (speed: number) => {
    updateStateOptimistically(
      (current) => {
        current.data.spool_speed_controller_state.minmax_max_speed = speed;
      },
      () =>
        requestSpoolSetMinMaxMaxSpeed({
          machine_identification_unique: machineIdentification,
          data: { SetSpoolMinMaxMaxSpeed: speed },
        }),
    );
  };

  const setSpoolForward = (forward: boolean) => {
    if (isWinding) {
      if (
        stateOptimistic.value?.data.spool_speed_controller_state.forward !==
        forward
      ) {
        toastError(
          "Spool Direction Not Changed",
          "The spool direction can't be changed while winding. Stop winding first.",
        );
      }
      return;
    }

    updateStateOptimistically(
      (current) => {
        current.data.spool_speed_controller_state.forward = forward;
      },
      () =>
        requestSpoolSetForward({
          machine_identification_unique: machineIdentification,
          data: { SetSpoolForward: forward },
        }),
    );
  };

  const setSpoolAdaptiveTensionTarget = (value: number) => {
    updateStateOptimistically(
      (current) => {
        current.data.spool_speed_controller_state.adaptive_tension_target =
          value;
      },
      () =>
        requestSpoolSetAdaptiveTensionTarget({
          machine_identification_unique: machineIdentification,
          data: { SetSpoolAdaptiveTensionTarget: value },
        }),
    );
  };

  const setSpoolAdaptiveRadiusLearningRate = (value: number) => {
    updateStateOptimistically(
      (current) => {
        current.data.spool_speed_controller_state.adaptive_radius_learning_rate =
          value;
      },
      () =>
        requestSpoolSetAdaptiveRadiusLearningRate({
          machine_identification_unique: machineIdentification,
          data: { SetSpoolAdaptiveRadiusLearningRate: value },
        }),
    );
  };

  const setSpoolAdaptiveMaxSpeedMultiplier = (value: number) => {
    updateStateOptimistically(
      (current) => {
        current.data.spool_speed_controller_state.adaptive_max_speed_multiplier =
          value;
      },
      () =>
        requestSpoolSetAdaptiveMaxSpeedMultiplier({
          machine_identification_unique: machineIdentification,
          data: { SetSpoolAdaptiveMaxSpeedMultiplier: value },
        }),
    );
  };

  const setSpoolAdaptiveAccelerationFactor = (value: number) => {
    updateStateOptimistically(
      (current) => {
        current.data.spool_speed_controller_state.adaptive_acceleration_factor =
          value;
      },
      () =>
        requestSpoolSetAdaptiveAccelerationFactor({
          machine_identification_unique: machineIdentification,
          data: { SetSpoolAdaptiveAccelerationFactor: value },
        }),
    );
  };

  const setSpoolAdaptiveDeaccelerationUrgencyMultiplier = (value: number) => {
    updateStateOptimistically(
      (current) => {
        current.data.spool_speed_controller_state.adaptive_deacceleration_urgency_multiplier =
          value;
      },
      () =>
        requestSpoolSetAdaptiveDeaccelerationUrgencyMultiplier({
          machine_identification_unique: machineIdentification,
          data: { SetSpoolAdaptiveDeaccelerationUrgencyMultiplier: value },
        }),
    );
  };

  // more requests for puller
  const { request: requestPullerSetAdaptiveMaxSpeedChangePercent } =
    useMachineMutation(
      z.object({
        SetPullerAdaptiveMaxSpeedChangePercent: z.number(),
      }),
    );
  const { request: requestPullerSetAdaptiveAdjustmentIntervalMeters } =
    useMachineMutation(
      z.object({
        SetPullerAdaptiveAdjustmentIntervalMeters: z.number(),
      }),
    );
  const { request: requestPullerSetAdaptiveStepPercent } = useMachineMutation(
    z.object({
      SetPullerAdaptiveStepPercent: z.number(),
    }),
  );
  const { request: requestPullerSetAdaptiveAcceptedDifference } =
    useMachineMutation(
      z.object({
        SetPullerAdaptiveAcceptedDifference: z.number(),
      }),
    );
  const { request: requestPullerSetAdaptiveReferenceMachine } =
    useMachineMutation(
      z.object({
        SetPullerAdaptiveReferenceMachine:
          machineIdentificationUnique.nullable(),
      }),
    );

  // more boilerplate junk setters from requests
  const setPullerAdaptiveMaxSpeedChangePercent = (percent: number) => {
    updateStateOptimistically(
      (current) => {
        current.data.puller_state.adaptive_speed_delta_max = percent;
      },
      () =>
        requestPullerSetAdaptiveMaxSpeedChangePercent({
          machine_identification_unique: machineIdentification,
          data: { SetPullerAdaptiveMaxSpeedChangePercent: percent },
        }),
    );
  };

  const setPullerAdaptiveAdjustmentIntervalMeters = (meters: number) => {
    updateStateOptimistically(
      (current) => {
        current.data.puller_state.adaptive_adjustment_distance = meters;
      },
      () =>
        requestPullerSetAdaptiveAdjustmentIntervalMeters({
          machine_identification_unique: machineIdentification,
          data: { SetPullerAdaptiveAdjustmentIntervalMeters: meters },
        }),
    );
  };

  const setPullerAdaptiveStepPercent = (percent: number) => {
    updateStateOptimistically(
      (current) => {
        current.data.puller_state.adaptive_change_per_step = percent;
      },
      () =>
        requestPullerSetAdaptiveStepPercent({
          machine_identification_unique: machineIdentification,
          data: { SetPullerAdaptiveStepPercent: percent },
        }),
    );
  };

  const setPullerAdaptiveAcceptedDifference = (mm: number) => {
    updateStateOptimistically(
      (current) => {
        current.data.puller_state.allowed_diameter_deviation = mm;
      },
      () =>
        requestPullerSetAdaptiveAcceptedDifference({
          machine_identification_unique: machineIdentification,
          data: { SetPullerAdaptiveAcceptedDifference: mm },
        }),
    );
  };

  const setPullerAdaptiveReferenceMachine = (
    machineUid: {
      machine_identification: {
        vendor: number;
        machine: number;
      };
      serial: number;
    } | null,
  ) => {
    updateStateOptimistically(
      (current) => {
        current.data.puller_state.adaptive_reference_machine = machineUid;
      },
      () =>
        requestPullerSetAdaptiveReferenceMachine({
          machine_identification_unique: machineIdentification,
          data: { SetPullerAdaptiveReferenceMachine: machineUid },
        }),
    );
  };

  // Calculate loading states
  const isLoading = stateOptimistic.isOptimistic;
  const isDisabled = !stateOptimistic.isInitialized;

  // General Helper functions
  const machines = useMachines();
  // Filter machines for the correct type
  const filteredMachines = useMemo(
    () =>
      machines.filter(
        (m) =>
          m.machine_identification_unique.machine_identification.vendor ===
            VENDOR_QITECH &&
          m.machine_identification_unique.machine_identification.machine ===
            0x0006,
      ),
    [machines, machineIdentification],
  );

  // Get selected machine by serial
  const selectedMachine = useMemo(() => {
    const serial = state?.data.puller_state.adaptive_reference_machine?.serial;

    return (
      filteredMachines.find(
        (m) => m.machine_identification_unique.serial === serial,
      ) ?? null
    );
  }, [filteredMachines, state]);

  return {
    // Machine identity (graphs load database history with it)
    machineIdentification,

    // Consolidated state
    state: stateOptimistic.value?.data,

    filteredMachines,
    selectedMachine,

    // Default state for initial values
    defaultState: defaultState?.data,

    // Individual live values (TimeSeries)
    traversePosition,
    pullerSpeed,
    targetPullerSpeed,
    spoolRpm,
    tensionArmAngle,
    spoolProgress,

    // Loading states
    isLoading,
    isDisabled,
    isWinding,
    isPullerRunning,

    // Action functions
    enableTraverseLaserpointer,
    setMode,
    zeroTensionArmAngle,
    setTraverseLimitInner,
    setTraverseLimitOuter,
    gotoTraverseLimitInner,
    gotoTraverseLimitOuter,
    gotoTraverseHome,
    resetSpoolProgress,
    setTraverseStepSize,
    setTraversePadding,
    setTraverseEdgeDwellRevolutions,
    setTraverseStartDwellRevolutions,
    setPullerTargetSpeed,
    setPullerRegulationMode,
    setPullerForward,
    setPullerGearRatio,
    setSpoolAutomaticRequiredMeters,
    setSpoolAutomaticAction,
    setSpoolRegulationMode,
    setSpoolMinMaxMinSpeed,
    setSpoolMinMaxMaxSpeed,
    setSpoolForward,
    setSpoolAdaptiveTensionTarget,
    setSpoolAdaptiveRadiusLearningRate,
    setSpoolAdaptiveMaxSpeedMultiplier,
    setSpoolAdaptiveAccelerationFactor,
    setSpoolAdaptiveDeaccelerationUrgencyMultiplier,

    // new stuff
    setPullerAdaptiveMaxSpeedChangePercent,
    setPullerAdaptiveAdjustmentIntervalMeters,
    setPullerAdaptiveStepPercent,
    setPullerAdaptiveAcceptedDifference,
    setPullerAdaptiveReferenceMachine,
  };
}
