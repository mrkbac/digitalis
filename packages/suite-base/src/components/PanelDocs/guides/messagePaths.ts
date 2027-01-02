// SPDX-License-Identifier: MPL-2.0

import {
  MODIFIERS_BY_KIND,
  type MessagePathBinaryOperator,
  type ModifierDocs,
} from "@digitalis/message-path";
import type {
  PanelDocs,
  PanelDocsItem,
  PanelDocsSection,
} from "@digitalis/suite-base/components/PanelDocs/PanelDocs";

// Typed by the parser's operators, so a new one can't ship undocumented.
const OPERATORS: Record<MessagePathBinaryOperator, PanelDocsItem> = {
  "+": ["a + b", "Adds, e.g. `/a.x + 1.5`."],
  "-": ["a - b", "Subtracts, e.g. `/motor.commanded - /motor.measured`."],
  "*": ["a * b", "Multiplies, e.g. `/battery.voltage * /battery.current`."],
  "/": ["a / b", "Divides, e.g. `/a.x / /a.y`."],
  "%": ["a % b", "Remainder, with the sign of `b`: `/a.heading_deg % 360` is never negative."],
  "**": ["a ** b", "Power, e.g. `(/a.x ** 2 + /a.y ** 2) ** 0.5`."],
  "==": ["a == b", 'Equal, e.g. `/robot/state.mode == "auto"`.'],
  "!=": ["a != b", "Not equal, e.g. `/a.count != 0`."],
  "<": ["a < b", "Less than, e.g. `/battery.percentage < 0.2`."],
  "<=": ["a <= b", "Less than or equal, e.g. `/a.x <= $limit`."],
  ">": ["a > b", "Greater than, e.g. `/a.x > /b.x`."],
  ">=": ["a >= b", "Greater than or equal, e.g. `/a.x >= 0`."],
  and: ["a and b", "True when both are, e.g. `/a.x > 0 and /a.y > 0`."],
  or: ["a or b", "True when at least one is, e.g. `/a.x > 5 or /a.x < -5`."],
};

// One section for each kind, so a new function (or kind of function) shows up here on its own.
const FUNCTION_SECTIONS: Record<keyof typeof MODIFIERS_BY_KIND, string> = {
  scalar: "Functions: one number",
  arithmetic: "Functions: with arguments",
  reducer: "Functions: arrays and several fields",
  structural: "Functions: vectors, rotations and size",
  time: "Functions: message timing",
  topics: "Functions: other topics",
  frames: "Functions: other frames",
  stream: "Functions: over time",
};

function functionSections(): PanelDocsSection[] {
  return Object.entries(FUNCTION_SECTIONS).map(([kind, title]) => ({
    title,
    items: Object.entries<ModifierDocs>(
      MODIFIERS_BY_KIND[kind as keyof typeof MODIFIERS_BY_KIND],
    ).map(([name, { help, example }]) => [`.${name}()`, `${help} E.g. \`${example}\`.`] as const),
  }));
}

const docs: PanelDocs = {
  intro: "A message path picks a value out of a topic's messages, and can filter it or do math.",
  tasks: [
    {
      title: "Write a path",
      steps: [
        "Type a topic, e.g. `/odom`.",
        "Add fields with dots: `/odom.pose.pose.position.x`.",
        "Pick a suggestion to complete the rest.",
      ],
    },
    {
      title: "Change a value with a function",
      intro: "Functions go at the end of a path and can be chained.",
      steps: [
        "Type `.` after a number to list the functions that fit.",
        "Pick one, e.g. `/odom.twist.twist.linear.x.mul(3.6)` for km/h.",
        "Add another: `/odom.twist.twist.linear.x.mul(3.6).round(1)`.",
      ],
    },
    {
      title: "Read the points of a point cloud",
      intro: "`points` is the list of a cloud's points, each with the cloud's own fields.",
      steps: [
        "Add `.points[:]` to the topic, e.g. `/lidar.points[:]`.",
        "Keep only some points with a filter: `/lidar.points[:]{intensity>10}`.",
        "Read a field: `/lidar.points[:]{intensity>10}.z`.",
        "Get one number for a plot: `/lidar.points[:]{intensity>10}.z.min()`.",
      ],
    },
    {
      title: "Compare two topics",
      steps: [
        "Write the first path, e.g. `/cmd_vel.linear.x`.",
        "Add an operator with a space on each side.",
        "Add the other path: `/cmd_vel.linear.x - /odom.twist.twist.linear.x`.",
      ],
    },
  ],
  sections: [
    {
      title: "Fields and arrays",
      items: [
        ["Field", "`/odom.pose.pose.position.x`"],
        ["One element", "`/joint_states.position[0]`. Counts from 0."],
        ["From the end", "`/joint_states.position[-1]` is the last element."],
        ["A range", "`/joint_states.position[0:2]` is the first three. Both ends are included."],
        ["Every element", "`/detections.objects[:].score`"],
        [
          "Count or combine a range",
          "`/detections.objects[:].length()` or `/detections.objects[:].score.max()`. If the elements are texts or lists, `.length()` is that of each one. `array(/a.names[:]).length()` counts them.",
        ],
        ["Special characters", 'Put the name in quotes: `/a."my field"`. Backticks work too.'],
        ["List of values", "`[/a.x, /a.y, 0]`, e.g. for `[/a.x, /a.y].norm()`."],
      ],
    },
    {
      title: "Filters",
      items: [
        ["Keep matching messages", "`/robot/state{mode==2}.speed`"],
        ["Keep matching elements", "`/detections.objects[:]{id==3}.score`"],
        [
          "Compare",
          "`==`, `!=`, `<`, `<=`, `>` and `>=`, e.g. `/detections.objects[:]{score>=0.5}.id`.",
        ],
        ["Text", 'Goes in quotes: `/diagnostics.status[:]{name=="motor"}.level`.'],
        ["Enum names", "Work without quotes: `/robot/state{mode==DRIVING}.speed`."],
        ["Nested field", "`/detections.objects[:]{pose.position.x>0}.id`"],
        [
          "Combine",
          "Use `and`, `or`, `not` and parentheses: `/a{(x>0 or y>0) and not stopped}.speed`.",
        ],
        ["Functions", "Work too, e.g. `/a{x.abs()<2}.y`, but not other topics."],
        ["Math", "Fields can be compared and calculated with: `/a{x - 1<y * 2}.z`."],
        [
          "Missing field",
          "`/a{error==null}.x`, or `/a{error!=null}.x` for a present one. Nothing else matches it, also not with `not`.",
        ],
        [
          "On or off",
          "A field alone is true unless it is false, 0 or an empty text: `/detections.objects[:]{visible}.id`.",
        ],
        [
          "Compared with the whole list",
          "`/detections.objects[:]{score==score.max()}.id`. `score.max()` is the largest `score` of all.",
        ],
      ],
    },
    {
      title: "Point clouds",
      items: [
        ["Count", "`/lidar.points[:]{z<2}.length()` is how many points match."],
        ["Distance from the sensor", "`/lidar.points[:]{.norm()<20}.intensity`"],
        ["Inside a box", "`/lidar.points[:]{x.abs()<1.2 and y.abs()<0.6}.z`"],
        [
          "Compared with the whole cloud",
          "`/lidar.points[:]{t - t.min()<0.05}.z`. `t.min()` is the smallest `t` of all points.",
        ],
        ["Compressed clouds", "Draco and Cloudini clouds work the same."],
        [
          "In the 3D panel",
          "The topic's **Filter** setting takes only the filters, e.g. `{intensity>10}{z<2}`.",
        ],
        [
          "Computed fields",
          "The topic's setting for more fields to color by and filter, e.g. `age = t - t.min()`.",
        ],
      ],
    },
    {
      title: "Math and comparisons",
      items: [
        ["Spaces", "Needed around operators, as names can contain `-` and `/`."],
        ...Object.values(OPERATORS),
        ["not a", "The opposite, e.g. `not /robot/state.enabled`."],
        ["a == null", "True when a field is missing, e.g. `/a.error == null`. Also `!=`."],
        [
          "Without a topic",
          "A value like `2 * 4` or `$limit * 2`. In Plot, it draws a line there.",
        ],
        ["Order", "As in math. Use parentheses to change it: `(/a.x + /a.y) * 2`."],
        ["Arrays", "Work element by element, e.g. `/joint_states.position[:] * 57.3`."],
        [
          "Functions",
          "Go after parentheses: `(/a.x - /b.x).abs()`, or before: `abs(/a.x - /b.x)`.",
        ],
      ],
    },
    {
      title: "Other topics",
      items: [
        [
          "Which value",
          "Each message of the first topic uses the other's latest value up to then.",
        ],
        ["What fits", "Plain fields and single elements, e.g. `/a.x - /b.values[0]`."],
        ["As an argument", "`/a.x.sub(/b.x)`"],
      ],
    },
    {
      title: "Variables",
      items: [
        ["In a filter", "`/detections.objects[:]{id==$selected}.score`"],
        ["As an index", "`/joint_states.position[$joint]`"],
        ["In math", "`/a.x * $scale`"],
        ["As an argument", "`/a.x.mul($scale)`"],
      ],
    },
    {
      title: "Where functions work",
      items: [
        [
          "Math and functions",
          "Plot, State Transitions, Gauge, Indicator, Map, Watch, Table, Raw Messages and Pie Chart.",
        ],
        [
          "Functions over time",
          "Watch, and Plot with time on the X axis. One per path. Math with numbers may follow, e.g. `/a.x.derivative() * 3.6`.",
        ],
      ],
    },
    ...functionSections(),
  ],
};

export default docs;
