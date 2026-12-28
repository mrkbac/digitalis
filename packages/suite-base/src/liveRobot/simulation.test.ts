// SPDX-License-Identifier: MPL-2.0

import { Simulation, type RobotState } from "./simulation";
import { clearance, createRandom, DROP_SPOT } from "./world";

const DT = 0.05;

function run(simulation: Simulation, seconds: number, each: () => void = () => {}) {
  for (let i = 0; i < seconds / DT; i++) {
    simulation.step(DT);
    each();
  }
}

describe("Simulation", () => {
  it("carries boxes and charges for an hour without touching racks, walls or people", () => {
    const simulation = new Simulation();
    const { robot } = simulation;
    const states = new Set<RobotState>();
    let nearest = Infinity;
    let nearestPerson = Infinity;
    let stoodFor = 0;
    let stoodLongest = 0;
    run(simulation, 3600, () => {
      states.add(robot.state);
      nearest = Math.min(nearest, clearance(robot));
      for (const { x, y } of simulation.people()) {
        nearestPerson = Math.min(nearestPerson, Math.hypot(x - robot.x, y - robot.y));
      }
      stoodFor = robot.speed === 0 && robot.state !== "CHARGING" ? stoodFor + DT : 0;
      stoodLongest = Math.max(stoodLongest, stoodFor);
    });
    expect(robot.delivered).toBeGreaterThan(30);
    expect(nearest).toBeGreaterThan(0.3);
    expect(nearestPerson).toBeGreaterThan(0.5);
    expect(stoodLongest).toBeLessThan(20);
    expect(Array.from(states).sort()).toEqual([
      "CHARGING",
      "DRIVING",
      "DROPPING",
      "PICKING",
      "WAITING FOR PERSON",
    ]);
  });

  it("stops when commands stop, and goes back to work a little later", () => {
    const simulation = new Simulation();
    run(simulation, 1);
    for (let i = 0; i < 20; i++) {
      simulation.drive(0.5, 0.4);
      simulation.step(DT);
    }
    expect(simulation.robot).toMatchObject({ state: "MANUAL", speed: 0.5 });
    run(simulation, 1.5);
    expect(simulation.robot).toMatchObject({ state: "MANUAL", speed: 0, turn: 0 });
    run(simulation, 4);
    expect(simulation.robot.state).toBe("DRIVING");
    expect(simulation.robot.speed).toBeGreaterThan(0.1);
  });

  it.each([
    [0.5, 0.35],
    [0.5, -0.35],
    [-0.5, 0.35],
    [1, 0],
  ])("frees itself after being driven into a rack (%f m/s, %f rad/s)", (speed, turn) => {
    const simulation = new Simulation();
    run(simulation, 8);
    run(simulation, 12, () => {
      simulation.drive(speed, turn);
    });
    expect(clearance(simulation.robot)).toBeGreaterThan(0.3);
    const { x, y } = simulation.robot;
    run(simulation, 30);
    expect(Math.hypot(simulation.robot.x - x, simulation.robot.y - y)).toBeGreaterThan(2);
  });

  // 110 once froze at a rack's corner, 974 in front of a person who couldn't decide where to go
  const random = createRandom(5);
  const between = (limit: number) => (random() - 0.5) * 2 * limit;
  const cases = Array.from({ length: 975 }, (_, i) => ({
    i,
    start: random() * 60,
    goal: { x: between(12), y: between(8) },
    speed: between(1),
    turn: between(1.5),
  })).filter(({ i }) => i < 20 || i === 110 || i === 974);
  it.each(cases)("goes on after goal or drive $i", ({ i, start, goal, speed, turn }) => {
    const simulation = new Simulation();
    run(simulation, start);
    if (i % 2 === 0) {
      simulation.goTo(goal);
    } else {
      run(simulation, 6, () => {
        simulation.drive(speed, turn);
      });
    }
    let nearest = Infinity;
    const look = () => {
      for (const person of simulation.people()) {
        const { robot } = simulation;
        nearest = Math.min(nearest, Math.hypot(person.x - robot.x, person.y - robot.y));
      }
    };
    run(simulation, 60, look);
    const { robot } = simulation;
    const before = { x: robot.x, y: robot.y };
    let farthest = 0;
    run(simulation, 60, () => {
      farthest = Math.max(farthest, Math.hypot(robot.x - before.x, robot.y - before.y));
    });
    expect(farthest).toBeGreaterThan(1);
    expect(nearest).toBeGreaterThan(0.6);
  });

  it.each(["CHARGING", "PICKING"] as const)("goes back when taken away while %s", (state) => {
    const simulation = new Simulation();
    const { robot } = simulation;
    for (let i = 0; i < 3600 / DT && robot.state !== state; i++) {
      simulation.step(DT);
    }
    expect(robot.state).toBe(state);
    const { x, y, battery } = robot;
    run(simulation, 2, () => {
      simulation.drive(-0.5, 0);
    });
    expect(Math.hypot(robot.x - x, robot.y - y)).toBeGreaterThan(0.5);
    expect(robot.isLoaded).toBe(false);

    for (let i = 0; i < 60 / DT && robot.state !== state; i++) {
      simulation.step(DT);
    }
    expect(robot.state).toBe(state);
    expect(Math.hypot(robot.x - x, robot.y - y)).toBeLessThan(0.4);
    run(simulation, 60);
    expect(
      state === "CHARGING" ? robot.battery > battery : robot.delivered + Number(robot.isLoaded) > 0,
    ).toBe(true);
  });

  it("ignores zeros that Teleop sends before anyone drives", () => {
    const simulation = new Simulation();
    simulation.drive(0, 0);
    run(simulation, 1);
    expect(simulation.robot.state).toBe("DRIVING");
  });

  it("drives to a goal, also when it lies in a rack", () => {
    const simulation = new Simulation();
    simulation.goTo({ x: -5, y: -1.7 });
    let nearest = Infinity;
    run(simulation, 30, () => {
      nearest = Math.min(nearest, Math.hypot(simulation.robot.x + 5, simulation.robot.y + 1.7));
    });
    expect(nearest).toBeLessThan(1.6);

    simulation.goTo(DROP_SPOT);
    expect(simulation.path.at(-1)!.x).toBeCloseTo(DROP_SPOT.x, 0);
  });
});
