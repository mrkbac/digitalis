// SPDX-License-Identifier: MPL-2.0

import { planPath } from "./planner";
import {
  clearance,
  createRandom,
  DOCK,
  DROP_SPOT,
  PICK_SPOTS,
  type Color,
  type Point2,
} from "./world";

export type RobotState =
  | "CHARGING"
  | "DRIVING"
  | "DROPPING"
  | "MANUAL"
  | "PICKING"
  | "WAITING FOR PERSON";

export type Robot = Point2 & {
  yaw: number;
  /** m/s forward and rad/s to the left. */
  speed: number;
  turn: number;
  /** Percent. */
  battery: number;
  state: RobotState;
  isLoaded: boolean;
  /** Boxes delivered so far. */
  delivered: number;
};

export type Person = Point2 & { id: number; yaw: number; speed: number; color: Color };

type Task =
  | { type: "drive"; to: Point2; then: "charge" | "drop" | "none" | "pick" }
  | { type: "wait"; to: Point2; until: number; then: "charge" | "drop" | "none" | "pick" };

type Walker = Person & {
  route: readonly Point2[];
  next: number;
  isForward: boolean;
  waited: number;
};

const ROBOT_RADIUS = 0.38;
/** People keep this far from the robot, middle to middle. */
const PERSONAL_SPACE = 0.7;
const MAX_SPEED = 1.1;
const MAX_TURN = 1.6;
const ACCELERATION = 1.2;
const TURN_ACCELERATION = 5;
/** After the last command by hand, the robot goes on by itself. */
const MANUAL_HOLD_SEC = 4;
/** A command counts for this long, so a lost connection doesn't keep the robot driving. */
const COMMAND_TIMEOUT_SEC = 0.5;

const WALKS: readonly { color: Color; speed: number; route: readonly Point2[] }[] = [
  {
    color: [0.95, 0.77, 0.06],
    speed: 0.9,
    route: [
      { x: -9.6, y: -2.6 },
      { x: 0.75, y: -2.6 },
      { x: 0.75, y: 2.6 },
      { x: -9.6, y: 2.6 },
    ],
  },
  {
    color: [0.93, 0.36, 0.15],
    speed: 1.05,
    route: [
      { x: 9.7, y: 0.75 },
      { x: 9.7, y: 7 },
      { x: 0.75, y: 7 },
      { x: 0.75, y: 0.75 },
    ],
  },
  {
    color: [0.36, 0.72, 0.36],
    speed: 0.75,
    route: [
      { x: -0.75, y: -6.9 },
      { x: 8.8, y: -6.9 },
      { x: 9.7, y: -4.1 },
      { x: -0.75, y: -4.1 },
    ],
  },
];

const clamp = (value: number, limit: number) => Math.min(limit, Math.max(-limit, value));
const wrapAngle = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
const approach = (value: number, target: number, step: number) =>
  value + clamp(target - value, step);

/** The robot, the people around it, and what they do, in steps of a clock that starts at 0. */
export class Simulation {
  public readonly robot: Robot = {
    x: -10,
    y: 0,
    yaw: 0,
    speed: 0,
    turn: 0,
    battery: 68,
    state: "DRIVING",
    isLoaded: false,
    delivered: 0,
  };
  public path: readonly Point2[] = [];
  public time = 0;

  #random = createRandom(3);
  #walkers: Walker[] = WALKS.map((walk, id) => ({
    ...walk,
    ...walk.route[0]!,
    id: id + 1,
    yaw: 0,
    next: 1,
    isForward: true,
    waited: 0,
  }));
  #task: Task;
  /** The point of `path` the robot heads for. */
  #pathIndex = 0;
  #command = { speed: 0, turn: 0, time: -Infinity };

  public constructor() {
    this.#task = this.#driveTo(PICK_SPOTS[4]!, "pick");
  }

  public people(): readonly Person[] {
    return this.#walkers;
  }

  /** Drives by hand; the robot takes over again a few seconds after the last command. */
  public drive(speed: number, turn: number): void {
    if (!Number.isFinite(speed) || !Number.isFinite(turn)) {
      return;
    }
    const isStop = speed === 0 && turn === 0;
    // Teleop sends zeros when the stick is released; those alone don't take over
    if (isStop && this.time - this.#command.time > MANUAL_HOLD_SEC) {
      return;
    }
    this.#command = {
      speed: clamp(speed, MAX_SPEED),
      turn: clamp(turn, MAX_TURN),
      time: isStop ? this.#command.time : this.time,
    };
  }

  /** Sends the robot somewhere; it goes back to work from there. */
  public goTo(point: Point2): void {
    if (Number.isFinite(point.x) && Number.isFinite(point.y)) {
      this.#command.time = -Infinity;
      this.#task = this.#driveTo(point, "none");
    }
  }

  public step(dt: number): void {
    this.time += dt;
    for (const walker of this.#walkers) {
      this.#walk(walker, dt);
    }
    const sinceCommand = this.time - this.#command.time;
    if (sinceCommand < MANUAL_HOLD_SEC) {
      this.robot.state = "MANUAL";
      const isFresh = sinceCommand < COMMAND_TIMEOUT_SEC;
      this.#move(isFresh ? this.#command.speed : 0, isFresh ? this.#command.turn : 0, dt);
    } else {
      if (this.robot.state === "MANUAL") {
        // Back to where it was driving, picking or charging
        this.#task = this.#driveTo(this.#task.to, this.#task.then);
      }
      this.#work(dt);
    }
    if (this.robot.state === "CHARGING") {
      this.robot.battery = Math.min(100, this.robot.battery + 2.2 * dt);
    } else {
      const drain = 0.03 + 0.11 * Math.abs(this.robot.speed) + 0.03 * Math.abs(this.robot.turn);
      this.robot.battery = Math.max(1, this.robot.battery - drain * dt);
    }
  }

  #driveTo(to: Point2, then: Task["then"]): Task {
    this.path = planPath(this.robot, to);
    this.#pathIndex = 1;
    return { type: "drive", to, then };
  }

  #work(dt: number): void {
    const task = this.#task;
    if (task.type === "wait") {
      this.#move(0, 0, dt);
      const isDone = task.then === "charge" ? this.robot.battery >= 96 : this.time >= task.until;
      if (isDone) {
        this.#finish(task.then);
      }
      return;
    }
    if (this.#followPath(dt)) {
      this.path = [];
      this.robot.state = (
        { charge: "CHARGING", drop: "DROPPING", pick: "PICKING", none: "DRIVING" } as const
      )[task.then];
      this.#task = { type: "wait", to: task.to, until: this.time + 3, then: task.then };
    }
  }

  #finish(done: Task["then"]): void {
    const { robot } = this;
    if (done === "pick") {
      robot.isLoaded = true;
    } else if (done === "drop") {
      robot.isLoaded = false;
      robot.delivered++;
    }
    if (robot.isLoaded) {
      this.#task = this.#driveTo(DROP_SPOT, "drop");
    } else if (robot.battery < 30) {
      this.#task = this.#driveTo(DOCK, "charge");
    } else {
      const spot = PICK_SPOTS[Math.floor(this.#random() * PICK_SPOTS.length)]!;
      this.#task = this.#driveTo(spot, "pick");
    }
  }

  /** Drives towards a point a little ahead on the path. Returns whether the robot has arrived. */
  #followPath(dt: number): boolean {
    const { robot, path } = this;
    while (
      this.#pathIndex < path.length - 1 &&
      Math.hypot(path[this.#pathIndex]!.x - robot.x, path[this.#pathIndex]!.y - robot.y) < 0.5
    ) {
      this.#pathIndex++;
    }
    const target = path[this.#pathIndex]!;
    const left = Math.hypot(target.x - robot.x, target.y - robot.y);
    const isLast = this.#pathIndex === path.length - 1;
    if (isLast && left < 0.15) {
      return true;
    }
    const heading = wrapAngle(Math.atan2(target.y - robot.y, target.x - robot.x) - robot.yaw);
    const isBlocked = this.#walkers.some((person) => {
      const dx = person.x - robot.x;
      const dy = person.y - robot.y;
      const ahead = dx * Math.cos(robot.yaw) + dy * Math.sin(robot.yaw);
      const aside = Math.abs(dy * Math.cos(robot.yaw) - dx * Math.sin(robot.yaw));
      return ahead > 0 && ahead < 1.7 && aside < 0.62;
    });
    robot.state = isBlocked ? "WAITING FOR PERSON" : "DRIVING";
    // Slower in curves and before the goal
    const facing = Math.max(0, Math.cos(heading)) ** 3;
    const speed = Math.min(MAX_SPEED * facing, isLast ? 0.15 + left : MAX_SPEED);
    this.#move(isBlocked ? 0 : speed, clamp(heading * 2.4, MAX_TURN), dt);
    return false;
  }

  #move(speed: number, turn: number, dt: number): void {
    const { robot } = this;
    robot.speed = approach(robot.speed, speed, ACCELERATION * dt);
    robot.turn = approach(robot.turn, turn, TURN_ACCELERATION * dt);
    robot.yaw = wrapAngle(robot.yaw + robot.turn * dt);
    const x = robot.x + Math.cos(robot.yaw) * robot.speed * dt;
    const y = robot.y + Math.sin(robot.yaw) * robot.speed * dt;
    // Racks and walls run along x and y, so the robot slides along them instead of getting stuck
    const wanted = { x, y };
    const next = [wanted, { x, y: robot.y }, { x: robot.x, y }].find((point) =>
      this.#hasRoom(point),
    );
    if (!next) {
      robot.speed = 0;
      return;
    }
    if (next !== wanted) {
      robot.speed = (Math.sign(robot.speed) * Math.hypot(next.x - robot.x, next.y - robot.y)) / dt;
    }
    robot.x = next.x;
    robot.y = next.y;
  }

  /** Whether the robot can move to a point. It can always move away from what it touches. */
  #hasRoom(point: Point2): boolean {
    const { robot } = this;
    const room = clearance(point);
    return (
      (room >= ROBOT_RADIUS || room >= clearance(robot)) &&
      this.#walkers.every(
        (person) =>
          Math.hypot(person.x - point.x, person.y - point.y) >=
          Math.min(ROBOT_RADIUS + 0.25, Math.hypot(person.x - robot.x, person.y - robot.y)),
      )
    );
  }

  #walk(walker: Walker, dt: number): void {
    const { route } = walker;
    const target = route[walker.next]!;
    const dx = target.x - walker.x;
    const dy = target.y - walker.y;
    const left = Math.hypot(dx, dy);
    const nextOnRoute = () =>
      (walker.next + (walker.isForward ? 1 : route.length - 1)) % route.length;
    if (left < 0.1) {
      walker.next = nextOnRoute();
      return;
    }
    const toRobot = Math.hypot(this.robot.x - walker.x, this.robot.y - walker.y);
    if (toRobot > 1.1) {
      walker.waited = 0;
    } else if (walker.waited > 2.5) {
      // Both are in each other's way: the person turns around. Not always after the same time, so
      // two people can't keep the robot between them forever.
      walker.isForward = !walker.isForward;
      walker.next = nextOnRoute();
      walker.waited = -3 * this.#random();
      return;
    }
    // Narrow enough that at a corner of the route the robot is never in both directions
    const isTowardsRobot =
      (this.robot.x - walker.x) * dx + (this.robot.y - walker.y) * dy > 0.8 * toRobot * left;
    if (toRobot < 1.1 && isTowardsRobot) {
      walker.speed = 0;
      walker.waited += dt;
      return;
    }
    const { speed } = WALKS[walker.id - 1]!;
    const step = Math.min(left, speed * dt);
    let next: Point2 | undefined = {
      x: walker.x + (dx / left) * step,
      y: walker.y + (dy / left) * step,
    };
    const distance = ({ x, y }: Point2) => Math.hypot(this.robot.x - x, this.robot.y - y);
    if (distance(next) < Math.min(PERSONAL_SPACE, toRobot)) {
      // Around the robot, on the side that leads to the target, and along the racks next to it
      walker.waited += dt;
      const awayX = (walker.x - this.robot.x) / toRobot;
      const awayY = (walker.y - this.robot.y) / toRobot;
      const side = dy * awayX < dx * awayY ? -step : step;
      const x = walker.x - awayY * side;
      const y = walker.y + awayX * side;
      const room = Math.min(0.3, clearance(walker));
      next = [
        { x, y },
        { x, y: walker.y },
        { x: walker.x, y },
      ].find((point) => clearance(point) >= room && distance(point) >= toRobot);
      if (!next) {
        walker.speed = 0;
        return;
      }
    }
    walker.speed = speed;
    const direction = Math.atan2(next.y - walker.y, next.x - walker.x);
    walker.yaw += clamp(wrapAngle(direction - walker.yaw), 4 * dt);
    walker.x = next.x;
    walker.y = next.y;
  }
}
