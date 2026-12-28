// SPDX-License-Identifier: MPL-2.0

import type { LayoutData } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";

/** Bump when the layout changes, so people who opened the robot before get the new one. */
export const LIVE_ROBOT_LAYOUT_VERSION = 1;

/** The panels the simulated robot opens with. */
export const liveRobotLayout: LayoutData = {
  configById: {
    "3D!robot": {
      cameraState: {
        distance: 9,
        perspective: true,
        phi: 52,
        target: [0, 0, 0],
        targetOffset: [0, 0, 0],
        targetOrientation: [0, 0, 0, 1],
        thetaOffset: 90,
        fovy: 45,
        near: 0.1,
        far: 5000,
      },
      followMode: "follow-pose",
      followTf: "base_link",
      scene: { transforms: { showLabel: false, axisScale: 0, lineWidth: 0 } },
      topics: {
        "/robot_description": { visible: true },
        "/warehouse": { visible: true },
        "/map": {
          visible: true,
          colorMode: "custom",
          minColor: "#8a94a03d",
          maxColor: "#5b6675ff",
          unknownColor: "#00000000",
          invalidColor: "#00000000",
        },
        "/lidar/points": {
          visible: true,
          colorField: "intensity",
          colorMode: "colormap",
          colorMap: "turbo",
          pointSize: 2.5,
        },
        "/people": { visible: true },
        "/load": { visible: true },
        "/plan": { visible: true, type: "line", lineWidth: 0.09, gradient: ["#ff7a1a", "#ffc53d"] },
      },
      publish: {
        type: "pose",
        poseTopic: "/goal_pose",
        pointTopic: "/clicked_point",
        poseEstimateTopic: "/initialpose",
        poseEstimateXDeviation: 0.5,
        poseEstimateYDeviation: 0.5,
        poseEstimateThetaDeviation: 0.26179939,
      },
    },
    "Image!camera": {
      imageMode: {
        imageTopic: "/camera/image/compressed",
        calibrationTopic: "/camera/camera_info",
      },
    },
    "Teleop!drive": { topic: "/cmd_vel", gamepad: false },
    "Gauge!battery": {
      path: "/battery.percentage.@mul(100)",
      minValue: 0,
      maxValue: 100,
      foxglovePanelTitle: "Battery %",
    },
    "StateTransitions!state": {
      isSynced: true,
      xAxisRange: 30,
      paths: [
        { value: "/state.data", label: "Robot", enabled: true, timestampMethod: "receiveTime" },
      ],
    },
    "Plot!speed": {
      paths: [
        {
          value: "/odom.twist.twist.linear.x",
          label: "Speed (m/s)",
          enabled: true,
          timestampMethod: "receiveTime",
        },
        {
          value: "/odom.twist.twist.angular.z",
          label: "Turn (rad/s)",
          enabled: true,
          timestampMethod: "receiveTime",
        },
      ],
      followingViewWidth: 30,
      isSynced: false,
    },
  },
  globalVariables: {},
  userNodes: {},
  playbackConfig: { speed: 1 },
  layout: {
    direction: "row",
    children: [
      { panels: ["3D!robot"] },
      {
        direction: "column",
        children: [
          { panels: ["Image!camera"] },
          {
            direction: "row",
            children: [{ panels: ["Teleop!drive"] }, { panels: ["Gauge!battery"] }],
            sizes: [60, 40],
          },
          { panels: ["StateTransitions!state"] },
          { panels: ["Plot!speed"] },
        ],
        sizes: [28, 41, 12, 19],
      },
    ],
    sizes: [62, 38],
  },
  version: 2,
};
