# /// script
# requires-python = ">=3.12"
# dependencies = [
#   "av==19.0.2", "foxglove-schemas-protobuf==0.4.0", "mcap==1.6.0", "mcap-ros1-support==0.7.3",
#   "numpy==2.5.5", "opencv-python-headless==5.1.0.95", "pillow==13.0.0", "rosbags==0.11.9", "tfrecord==1.14.7",
#   "zarr==3.4.2", "zstandard==0.25.0",
# ]
# ///
# SPDX-License-Identifier: MPL-2.0
"""Cut the panel guide's demo clip from the CitrusFarm sample (citrusfarm-v1.mcap).

18 s of a wheeled robot at the end of an orchard row: it drives out of the row, turns around and
drives into the next one. Cameras are re-encoded small as H.264 (plays in every browser), the
lidar is thinned, and topics the demos don't show are dropped. Topics the dataset doesn't have
(battery, diagnostics, logs, a beeper, ...) are generated from the real motion, so they agree
with it:

- 2 s: the robot leaves the row and starts its turn; the reversing beeper sounds.
- 10 s: the multispectral camera stops (error diagnostics, a log timeout, a stale topic).
- ~11 s: the battery drops below 20 % (it drains faster while turning).
- 13 s: it enters the next row.

    uv run ci/create-docs-demo.py citrusfarm-v1.mcap --cloudini-converter cloudini_rosbag_converter
"""

import argparse
import importlib.util
import io
import math
import shutil
import tempfile
from pathlib import Path
from subprocess import run

import av
import numpy as np
from foxglove_schemas_protobuf.CameraCalibration_pb2 import CameraCalibration
from foxglove_schemas_protobuf.Color_pb2 import Color
from foxglove_schemas_protobuf.CompressedImage_pb2 import CompressedImage
from foxglove_schemas_protobuf.CompressedVideo_pb2 import CompressedVideo
from foxglove_schemas_protobuf.FrameTransforms_pb2 import FrameTransforms
from foxglove_schemas_protobuf.ImageAnnotations_pb2 import ImageAnnotations
from foxglove_schemas_protobuf.Point2_pb2 import Point2
from foxglove_schemas_protobuf.PointsAnnotation_pb2 import PointsAnnotation
from foxglove_schemas_protobuf.RawAudio_pb2 import RawAudio
from foxglove_schemas_protobuf.TextAnnotation_pb2 import TextAnnotation
from mcap.reader import make_reader
from mcap_ros1.decoder import DecoderFactory as Ros1Decoder
from PIL import Image
from rosbags.typesys import get_types_from_msg

_spec = importlib.util.spec_from_file_location(
    "samples", Path(__file__).with_name("create-dataset-samples.py")
)
samples = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(samples)
NSEC, ROS, Recording, Schema = (
    samples.NSEC,
    samples.ROS,
    samples.Recording,
    samples.Schema,
)
header, stamp, frame_transform = samples.header, samples.stamp, samples.frame_transform

CLIP_FROM, CLIP_SEC = 33, 18
TURN_START, TURN_END, CAMERA_DIES = 2.0, 13.0, 10.0

ROS.register(
    get_types_from_msg("float32[] watts", "demo_msgs/msg/PowerUsage")
    | get_types_from_msg("float64 roll\nfloat64 pitch", "demo_msgs/msg/Tilt")
    | get_types_from_msg("string mode\nfloat64 battery", "demo_msgs/msg/RobotState")
)
T = ROS.types

# source topic -> clip topic, for messages copied as they are
COPY = {
    "/jackal_velocity_controller/odom": "/odom",
    "/piksi/navsatfix_best_fix": "/gps/fix",
    "/tf": "/tf",
}
IMU_EVERY = 4  # 200 Hz -> 50 Hz

# source topic -> clip topic, frame, width, frames per second
CAMERAS = {
    "/camera/left": ("/camera/front", "camera_front", 640, 10),
    "/camera/right": ("/camera/front_right", "camera_front_right", 320, 5),
    "/camera/thermal": ("/camera/thermal", "camera_thermal", 320, 5),
    "/camera/red_green_nir": ("/camera/multispectral", "camera_multispectral", 320, 5),
}
FRONT = CAMERAS["/camera/left"][0]
UPSIDE_DOWN = "/camera/thermal"
DIES = "/camera/multispectral"
# Approximate mounts on base_link: x forward, z up (m).
MOUNTS = {
    "camera_front": (0.25, 0.06, 0.45),
    "camera_front_right": (0.25, -0.06, 0.45),
    "camera_thermal": (0.22, 0.0, 0.55),
    "camera_multispectral": (0.22, 0.0, 0.6),
}
# Rotates base_link (x forward, z up) to an optical frame (z forward, y down).
OPTICAL = (-0.5, 0.5, -0.5, 0.5)


def quat_yaw(q) -> float:
    return math.atan2(2 * (q.w * q.z + q.x * q.y), 1 - 2 * (q.y * q.y + q.z * q.z))


def copied_schema(schema, channel) -> Schema:
    """The schema of a message copied unchanged from the source."""
    return Schema(schema.name, schema.encoding, schema.data, channel.message_encoding)


def window(log_time: int, start: int) -> float | None:
    """Seconds into the clip, or None outside it."""
    t = (log_time - start) / NSEC - CLIP_FROM
    return t if 0 <= t < CLIP_SEC else None


def decode_video(
    packets: list[tuple[int, bytes]], codec: str
) -> list[tuple[int, Image.Image]]:
    decoder = av.CodecContext.create(codec, "r")
    frames = []
    times = iter(t for t, _ in packets)
    for _, data in packets:
        for frame in decoder.decode(av.Packet(data)):
            frames.append((next(times), frame.to_image()))
    for frame in decoder.decode(None):
        frames.append((next(times), frame.to_image()))
    return frames


def thin_clouds(rec: Recording, source: Path, start: int, converter: Path) -> None:
    """Every other sweep, every other point within 40 m, re-encoded coarser."""
    with tempfile.TemporaryDirectory() as tmp:
        compressed, plain = Path(tmp) / "in.mcap", Path(tmp) / "plain.mcap"
        cut = Recording()
        with source.open("rb") as stream:
            for schema, channel, msg in make_reader(stream).iter_messages(
                topics=["/lidar/points"]
            ):
                if window(msg.log_time, start) is not None:
                    cut.raw(
                        msg.log_time,
                        channel.topic,
                        copied_schema(schema, channel),
                        msg.data,
                    )
        cut.write(compressed)
        run(
            [str(converter), "-f", str(compressed), "-o", str(plain), "-d", "-y"],
            check=True,
        )
        lidar = Recording()
        with plain.open("rb") as stream:
            for index, (_, _, msg) in enumerate(make_reader(stream).iter_messages()):
                if index % 2:
                    continue
                cloud = ROS.deserialize_cdr(msg.data, samples.CLOUD)
                fields = {f.name: f.offset for f in cloud.fields}
                raw = cloud.data.reshape(-1, cloud.point_step)
                xyzi = np.stack(
                    [
                        raw[:, fields[n] : fields[n] + 4].copy().view("<f4")[:, 0]
                        for n in ("x", "y", "z", "intensity")
                    ],
                    axis=1,
                )
                keep = np.isfinite(xyzi).all(axis=1) & (
                    np.linalg.norm(xyzi[:, :3], axis=1) < 40
                )
                lidar.ros(
                    msg.log_time,
                    "/lidar/points",
                    samples.CLOUD,
                    samples.cloud(msg.log_time, cloud.header.frame_id, xyzi[keep][::2]),
                )
        samples.add_cloudini(rec, lidar, converter)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "source", type=Path, help="citrusfarm-v1.mcap from the sample catalog"
    )
    # A string, not a Path: Path drops "./", which tells shutil.which not to search PATH.
    parser.add_argument("--cloudini-converter", required=True)
    parser.add_argument("--output", type=Path, default=Path("docs-demo-v1.mcap"))
    args = parser.parse_args()
    # A bare name is looked up on PATH; checked before the slow camera work.
    found = shutil.which(args.cloudini_converter)
    if found is None:
        parser.error(f"cloudini converter not found: {args.cloudini_converter}")
    converter = Path(found).resolve()

    rec = Recording()
    with args.source.open("rb") as stream:
        ros1 = Ros1Decoder()  # caches one decoder per schema
        reader = make_reader(stream, decoder_factories=[ros1])
        summary = reader.get_summary()
        start = summary.statistics.message_start_time
        clip_start = start + CLIP_FROM * NSEC
        video: dict[str, list[tuple[int, bytes]]] = {topic: [] for topic in CAMERAS}
        calibration = None
        odom: list[tuple[float, float, float, float, float, float]] = []
        tilt: list[tuple[int, float, float]] = []
        imu_index = 0
        for schema, channel, msg in reader.iter_messages(
            topics=[
                *COPY,
                *CAMERAS,
                "/camera/left/camera_info",
                "/microstrain/imu/data",
            ]
        ):
            topic = channel.topic
            if topic in CAMERAS:
                # Whole stream: the clip starts mid-GOP, so decoding starts at the file's start.
                payload = (
                    (CompressedImage if topic == "/camera/thermal" else CompressedVideo)
                    .FromString(msg.data)
                    .data
                )
                video[topic].append((msg.log_time, payload))
                continue
            t = window(msg.log_time, start)
            if t is None:
                continue
            if topic == "/camera/left/camera_info":
                calibration = calibration or CameraCalibration.FromString(msg.data)
            elif topic == "/microstrain/imu/data":
                imu_index += 1
                if imu_index % IMU_EVERY == 0:
                    rec.raw(
                        msg.log_time,
                        "/imu",
                        copied_schema(schema, channel),
                        msg.data,
                    )
                if imu_index % 20 == 0:
                    imu = ros1.decoder_for("ros1", schema)(msg.data)
                    q = imu.orientation
                    roll = math.atan2(
                        2 * (q.w * q.x + q.y * q.z), 1 - 2 * (q.x**2 + q.y**2)
                    )
                    pitch = math.asin(max(-1, min(1, 2 * (q.w * q.y - q.z * q.x))))
                    tilt.append((msg.log_time, math.degrees(roll), math.degrees(pitch)))
            else:
                rec.raw(
                    msg.log_time,
                    COPY[topic],
                    copied_schema(schema, channel),
                    msg.data,
                )
                if topic == "/jackal_velocity_controller/odom":
                    o = ros1.decoder_for("ros1", schema)(msg.data)
                    p = o.pose.pose
                    odom.append(
                        (
                            msg.log_time,
                            p.position.x,
                            p.position.y,
                            quat_yaw(p.orientation),
                            o.twist.twist.linear.x,
                            o.twist.twist.angular.z,
                        )
                    )

    # Cameras: decoded from the start, cut, downsampled and re-encoded as H.264.
    for source_topic, (topic, frame, width, fps) in CAMERAS.items():
        packets = video[source_topic]
        if source_topic == "/camera/thermal":
            frames = [(t, Image.open(io.BytesIO(data))) for t, data in packets]
        else:
            frames = decode_video(packets, "hevc")
        source_fps = round((len(frames) - 1) * NSEC / (frames[-1][0] - frames[0][0]))
        until = CAMERA_DIES if topic == DIES else CLIP_SEC
        frames = [
            (t, image.rotate(180) if topic == UPSIDE_DOWN else image)
            for t, image in frames[:: max(1, source_fps // fps)]
            if (s := window(t, start)) is not None and s < until
        ]
        rec.video(topic, frame, frames, fps, width, codec="h264", crf=30)
        if topic == FRONT:
            front_size = (
                width,
                round(width * frames[0][1].height / frames[0][1].width / 2) * 2,
            )
            front_times = [t for t, _ in frames]

    # Calibration scaled to the front camera's new size, and the camera mounts.
    sx = front_size[0] / calibration.width
    sy = front_size[1] / calibration.height
    k = list(calibration.K)
    k[0], k[2], k[4], k[5] = k[0] * sx, k[2] * sx, k[4] * sy, k[5] * sy
    p = list(calibration.P)
    p[0], p[2], p[5], p[6] = p[0] * sx, p[2] * sx, p[5] * sy, p[6] * sy
    for t in front_times[::5]:
        rec.proto(
            t,
            FRONT + "/camera_info",
            CameraCalibration(
                timestamp=stamp(t),
                frame_id="camera_front",
                width=front_size[0],
                height=front_size[1],
                distortion_model="plumb_bob",
                D=[0, 0, 0, 0, 0],
                K=k,
                R=[1, 0, 0, 0, 1, 0, 0, 0, 1],
                P=p,
            ),
        )
    rec.proto(
        clip_start,
        "/tf_static",
        FrameTransforms(
            transforms=[
                frame_transform(
                    clip_start, "base_link", "velodyne", (0.04, 0, 0.3787), (0, 0, 0, 1)
                ),
                frame_transform(
                    clip_start, "base_link", "imu_link", (0, 0, 0.2), (0, 0, 0, 1)
                ),
                *(
                    frame_transform(clip_start, "base_link", frame, xyz, OPTICAL)
                    for frame, xyz in MOUNTS.items()
                ),
            ]
        ),
    )

    generated(rec, clip_start, odom, tilt, front_times, front_size, k)
    thin_clouds(rec, args.source, start, converter)
    rec.write(
        args.output,
        "CitrusFarm, Hanzhe Teng et al., UC Riverside\n"
        "https://registry.opendata.aws/citrus-farm/\n"
        "https://creativecommons.org/licenses/by-sa/4.0/\n\n"
        "Adapted for Digitalis: 18 s cut, cameras downsampled and re-encoded, the thermal image "
        "turned upside down, the lidar thinned, topics renamed, and battery, power, tilt, state, "
        "diagnostics, log, audio and image annotation topics generated from the robot's motion.",
    )
    print(args.output, args.output.stat().st_size, "bytes")


def generated(rec, clip_start, odom, tilt, front_times, front_size, k) -> None:
    sec = lambda t: (t - clip_start) / NSEC
    at = lambda s: clip_start + round(s * NSEC)

    def motion(s: float):
        """The odometry sample nearest to `s` seconds."""
        return min(odom, key=lambda o: abs(sec(o[0]) - s))

    def battery(s: float) -> float:
        # Drains faster while turning: the wheels skid.
        return round(
            0.214 - 0.0006 * s - 0.0008 * max(0, min(s, TURN_END) - TURN_START), 4
        )

    def mode(s: float) -> str:
        return "TURNING" if TURN_START <= s < TURN_END else "DRIVING"

    ticks = lambda hz: [i / hz for i in range(int(CLIP_SEC * hz))]

    for s in ticks(1):
        _, _, _, _, v, w = motion(s)
        charge = battery(s)
        rec.ros(
            at(s),
            "/battery",
            "sensor_msgs/msg/BatteryState",
            T["sensor_msgs/msg/BatteryState"](
                header(at(s), "base_link"),
                23.1 + charge * 4,
                21.5,
                -(1.2 + abs(v) * 3 + abs(w) * 4),
                math.nan,
                math.nan,
                math.nan,
                charge,
                2,
                0,
                3,
                True,
                np.array([], dtype=np.float32),
                np.array([], dtype=np.float32),
                "base",
                "",
            ),
        )
        rec.ros(
            at(s),
            "/power",
            "demo_msgs/msg/PowerUsage",
            T["demo_msgs/msg/PowerUsage"](
                # Drive motors, computer, sensors, lights.
                np.array(
                    [
                        10 + 40 * abs(v) + 60 * abs(w),
                        45,
                        24 if s < CAMERA_DIES else 21,
                        8,
                    ],
                    dtype=np.float32,
                )
            ),
        )
        rec.ros(
            at(s),
            "/diagnostics",
            "diagnostic_msgs/msg/DiagnosticArray",
            diagnostics(at(s), s, v, w, charge),
        )
    for s in ticks(2):
        rec.ros(
            at(s),
            "/robot/state",
            "demo_msgs/msg/RobotState",
            T["demo_msgs/msg/RobotState"](mode(s), battery(s)),
        )
    for t, roll, pitch in tilt:
        rec.ros(
            t,
            "/imu/tilt",
            "demo_msgs/msg/Tilt",
            T["demo_msgs/msg/Tilt"](round(roll, 2), round(pitch, 2)),
        )

    for s, level, name, text in log_lines(battery):
        rec.ros(
            at(s),
            "/rosout",
            "rcl_interfaces/msg/Log",
            T["rcl_interfaces/msg/Log"](
                T["builtin_interfaces/msg/Time"](at(s) // NSEC, at(s) % NSEC),
                level,
                name,
                text,
                "",
                "",
                0,
            ),
        )

    rec.proto(
        at(TURN_START),
        "/microphone",
        RawAudio(
            timestamp=stamp(at(TURN_START)),
            data=beeps(),
            format="pcm-s16",
            sample_rate=16000,
            number_of_channels=1,
        ),
    )

    # The path the robot is about to drive, drawn on the front camera.
    green = Color(r=0.2, g=1, b=0.3, a=1)
    fx, cx, fy, cy = k[0], k[2], k[4], k[5]
    mx, _, mz = MOUNTS["camera_front"]
    for t in front_times[::2]:
        _, x0, y0, yaw0, v, _ = min(odom, key=lambda o: abs(o[0] - t))
        points = []
        for ot, x, y, *_ in odom:
            if not 0 < (ot - t) / NSEC < 4:
                continue
            dx, dy = x - x0, y - y0
            fwd = math.cos(yaw0) * dx + math.sin(yaw0) * dy - mx
            left = -math.sin(yaw0) * dx + math.cos(yaw0) * dy
            if fwd > 1:
                u, v_px = fx * -left / fwd + cx, fy * mz / fwd + cy
                if 0 <= u < front_size[0] and 0 <= v_px < front_size[1]:
                    points.append(Point2(x=u, y=v_px))
        rec.proto(
            t,
            FRONT + "/annotations",
            ImageAnnotations(
                points=[
                    PointsAnnotation(
                        timestamp=stamp(t),
                        type=4,
                        points=points,
                        outline_color=green,
                        thickness=4,
                    )
                ]
                if len(points) > 1
                else [],
                texts=[
                    TextAnnotation(
                        timestamp=stamp(t),
                        position=Point2(x=12, y=24),
                        text=f"{mode(sec(t))} {v:.1f} m/s",
                        font_size=16,
                        text_color=Color(r=0, g=0, b=0, a=1),
                        background_color=green,
                    )
                ],
            ),
        )


def status(hardware_id, name, level, message, values):
    return T["diagnostic_msgs/msg/DiagnosticStatus"](
        level,
        name,
        message,
        hardware_id,
        [
            T["diagnostic_msgs/msg/KeyValue"](key, value)
            for key, value in values.items()
        ],
    )


def diagnostics(t: int, s: float, v: float, w: float, charge: float):
    OK, WARN, ERROR = 0, 1, 2
    left_temp = 52 + s * 0.6 + (2 if TURN_START <= s else 0)
    camera = lambda rate: {"Rate (Hz)": rate, "Temperature (°C)": "41"}
    dead = s >= CAMERA_DIES
    return T["diagnostic_msgs/msg/DiagnosticArray"](
        header(t, ""),
        [
            status(
                "motor_driver",
                "Left motor",
                WARN if left_temp > 60 else OK,
                "Temperature high" if left_temp > 60 else "OK",
                {
                    "Temperature (°C)": f"{left_temp:.1f}",
                    "Current (A)": f"{0.4 + abs(v) * 2 + abs(w) * 3:.2f}",
                },
            ),
            status(
                "motor_driver",
                "Right motor",
                OK,
                "OK",
                {
                    "Temperature (°C)": f"{50 + s * 0.3:.1f}",
                    "Current (A)": f"{0.4 + abs(v) * 2 + abs(w) * 2.5:.2f}",
                },
            ),
            status(
                "power",
                "Battery",
                WARN if charge < 0.2 else OK,
                "Low charge" if charge < 0.2 else "OK",
                {
                    "Charge (%)": f"{charge * 100:.1f}",
                    "Voltage (V)": f"{23.1 + charge * 4:.2f}",
                    "Temperature (°C)": "31",
                },
            ),
            status(
                "lidar",
                "Scan rate",
                OK,
                "OK",
                {"Rate (Hz)": "5.0", "Temperature (°C)": "39"},
            ),
            status("camera_front", "Frame rate", OK, "OK", camera("10.0")),
            status("camera_front_right", "Frame rate", OK, "OK", camera("5.0")),
            status("camera_thermal", "Frame rate", OK, "OK", camera("5.0")),
            status(
                "camera_multispectral",
                "Frame rate",
                ERROR if dead else OK,
                "No frames" if dead else "OK",
                camera("0" if dead else "5.0"),
            ),
            status(
                "gps",
                "Fix",
                OK,
                "RTK fixed",
                {"Satellites": "17", "Temperature (°C)": "30"},
            ),
            status(
                "imu",
                "Orientation",
                OK,
                "OK",
                {"Rate (Hz)": "50.0", "Temperature (°C)": "33"},
            ),
            status(
                "computer",
                "CPU",
                WARN if abs(w) > 0.6 else OK,
                "High load" if abs(w) > 0.6 else "OK",
                {
                    "Load (%)": f"{40 + abs(w) * 40:.0f}",
                    "Temperature (°C)": f"{55 + abs(w) * 10:.0f}",
                },
            ),
            status(
                "computer",
                "Disk",
                OK,
                "OK",
                {"Free (GB)": "212", "Temperature (°C)": "34"},
            ),
        ],
    )


def log_lines(battery) -> list[tuple[float, int, str, str]]:
    DEBUG, INFO, WARN, ERROR = 10, 20, 30, 40
    lines = [
        (s + 0.05, INFO, "/camera_driver", f"Published frame {s * 10}, 10.0 fps")
        for s in range(CLIP_SEC)
    ]
    lines += [
        (s + 0.3, DEBUG, "/localization", f"Pose covariance {0.004 + s / 2000:.4f}")
        for s in range(0, CLIP_SEC, 3)
    ]
    low = next(s / 10 for s in range(CLIP_SEC * 10) if battery(s / 10) < 0.2)
    lines += [
        (0.4, INFO, "/planner", "Following row 3"),
        (TURN_START - 0.2, INFO, "/planner", "End of row 3, turning into row 4"),
        (TURN_START, INFO, "/beeper", "Turning alarm"),
        (
            CAMERA_DIES + 0.2,
            WARN,
            "/camera_multispectral",
            "Frame timeout after 200 ms, retrying",
        ),
        (
            CAMERA_DIES + 0.5,
            ERROR,
            "/camera_multispectral",
            "Frame timeout: no data for 500 ms, stopping stream",
        ),
        (TURN_END, INFO, "/planner", "Following row 4"),
        (
            low,
            WARN,
            "/battery_monitor",
            "Battery below 20 %, return to the charger after this row",
        ),
    ]
    return sorted(lines)


def beeps() -> bytes:
    """A reversing alarm: three beeps, 2 s in all."""
    rate = 16000
    s = np.arange(rate * 2) / rate
    beep, inside = np.floor(s / 0.6), s % 0.6
    fade = np.clip(np.minimum(inside / 0.02, (0.4 - inside) / 0.02), 0, 1) * (beep <= 2)
    return (np.sin(2 * np.pi * 1000 * s) * 9000 * fade).astype("<i2").tobytes()


if __name__ == "__main__":
    main()
