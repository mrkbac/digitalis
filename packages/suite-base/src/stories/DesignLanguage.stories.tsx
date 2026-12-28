// SPDX-License-Identifier: MPL-2.0

import cx from "clsx";
import { StoryObj } from "storybook-react-rsbuild";

import EmptyState from "@digitalis/suite-base/components/EmptyState";
import {
  Alert,
  Button,
  Checkbox,
  Chip,
  IconButton,
  LinearProgress,
  MenuItem,
  MenuList,
  Paper,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@digitalis/suite-base/ui";
import { iconSize, radius, useTheme } from "@digitalis/theme";
import * as icons from "@digitalis/theme/src/icons";

import classes from "./DesignLanguage.stories.module.css";

export default { title: "Design language" };

const SURFACES = ["canvas", "default", "paper", "menu"] as const;

const TYPE = [
  ["display", "24 / 32", "h1", "12.4 m/s"],
  ["title", "16 / 24", "h4", "Export recording"],
  ["reading", "13 / 20", "body1", "Choose the part of the recording to keep."],
  ["base", "12 / 16", "body2", "Display frame"],
  ["small", "11 / 16", "caption", "Last message 0.2 s ago"],
] as const;

function Sheet(
  props: React.PropsWithChildren<{ title: string; rule: string; wide?: boolean }>,
): React.JSX.Element {
  return (
    <section className={cx(classes.sheet, { [classes.wide!]: props.wide })}>
      <div>
        <Typography variant="h5">{props.title}</Typography>
        <Typography variant="body2" className={classes.quiet}>
          {props.rule}
        </Typography>
      </div>
      {props.children}
    </section>
  );
}

function DesignLanguage(): React.JSX.Element {
  const theme = useTheme();
  const { primary, error, warning, success, info } = theme.palette;
  return (
    <div className={classes.root}>
      <Sheet
        title="Color"
        rule="Gray chrome. Orange means now, do this, or this one. Status colors only mean status."
      >
        <div className={classes.swatches}>
          {SURFACES.map((name) => (
            <div key={name}>
              <div
                className={classes.swatch}
                style={{ backgroundColor: theme.palette.background[name] }}
              />
              <Typography variant="caption">
                {{ canvas: "Canvas", default: "Sheet", paper: "Raised", menu: "Float" }[name]}
              </Typography>
            </div>
          ))}
          {[
            ["Accent", primary.main],
            ["Hover time", theme.palette.time.hover],
            ["Error", error.main],
            ["Warning", warning.main],
            ["Success", success.main],
            ["Info", info.main],
          ].map(([name, color]) => (
            <div key={name}>
              <div className={classes.swatch} style={{ backgroundColor: color }} />
              <Typography variant="caption">{name}</Typography>
            </div>
          ))}
        </div>
      </Sheet>

      <Sheet title="Type" rule="Five sizes, three weights. Words in Inter, values in Plex Mono.">
        {TYPE.map(([name, size, variant, sample]) => (
          <div key={name} className={classes.typeRow}>
            <Typography variant="caption">{name}</Typography>
            <Typography variant="caption" className={classes.quiet}>
              {size}
            </Typography>
            <Typography variant={variant} noWrap>
              {sample}
            </Typography>
          </div>
        ))}
        <div className={classes.typeRow}>
          <Typography variant="caption">mono</Typography>
          <Typography variant="caption" className={classes.quiet}>
            12 / 16
          </Typography>
          <Typography variant="body2" className={classes.mono}>
            x −0.384 y 6.120 z 1.007
          </Typography>
        </div>
      </Sheet>

      <Sheet title="Shape" rule="What sits inside takes the next step down.">
        <div className={classes.row}>
          {(["item", "control", "sheet", "dialog"] as const).map((name) => (
            <div key={name} className={classes.shape} style={{ borderRadius: radius[name] }}>
              <Typography variant="caption">
                {name} {radius[name]}
              </Typography>
            </div>
          ))}
        </div>
      </Sheet>

      <Sheet title="Time" rule="Orange is now, gray is the time under the pointer. Everywhere.">
        <div className={classes.time}>
          <div className={cx(classes.line, classes.now)}>
            <span className={cx(classes.timeLabel, classes.mono)}>0:08.391</span>
          </div>
          <div className={cx(classes.line, classes.hover)}>
            <span className={cx(classes.timeLabel, classes.mono, classes.quiet)}>0:13.204</span>
          </div>
        </div>
      </Sheet>

      <Sheet title="Controls" rule="One filled button per view. The rest stay neutral.">
        <div className={classes.row}>
          <Button variant="contained">Export</Button>
          <Button variant="outlined">Choose folder</Button>
          <Button color="inherit">Cancel</Button>
          <Button variant="contained" disabled>
            Export
          </Button>
        </div>
        <div className={classes.row}>
          <TextField size="small" defaultValue="base_link" />
          <TextField size="small" placeholder="Search topics" />
          <TextField size="small" error defaultValue="/odom.twst" />
        </div>
        <div className={classes.row}>
          <ToggleButtonGroup size="small" value="pose" exclusive>
            <ToggleButton value="off">Off</ToggleButton>
            <ToggleButton value="pose">Pose</ToggleButton>
            <ToggleButton value="position">Position</ToggleButton>
          </ToggleButtonGroup>
          <Checkbox size="small" defaultChecked />
          <Checkbox size="small" />
          <Chip size="small" label="Point clouds" variant="outlined" />
          <Chip size="small" label="30 Hz" />
          {[icons.SearchIcon, icons.SettingsIcon, icons.MoreIcon].map((Icon, i) => (
            <IconButton key={i} size="small" aria-label="Example">
              <Icon fontSize="small" />
            </IconButton>
          ))}
          <IconButton size="small" color="primary" aria-label="Loop, on">
            <icons.RepeatIcon fontSize="small" />
          </IconButton>
        </div>
      </Sheet>

      <Sheet title="Menu" rule="Floats have a line and a shadow. Nothing else does.">
        <Paper elevation={0} className={classes.menu}>
          <MenuList dense>
            <MenuItem>
              <icons.SplitColumnsIcon fontSize="small" /> Split right
            </MenuItem>
            <MenuItem selected>
              <icons.FullscreenIcon fontSize="small" /> Fullscreen
            </MenuItem>
            <MenuItem disabled>
              <icons.CopyIcon fontSize="small" /> Paste settings
            </MenuItem>
            <MenuItem>
              <icons.DeleteIcon fontSize="small" /> Remove panel
            </MenuItem>
          </MenuList>
        </Paper>
      </Sheet>

      <Sheet title="Status" rule="An icon and a sentence that says what to do. Never color alone.">
        <Alert severity="error">The recording ends early. Download it again.</Alert>
        <Alert severity="warning">3 topics have no schema and are hidden.</Alert>
        <LinearProgress />
      </Sheet>

      <Sheet title="Empty" rule="One sentence. At most one action.">
        <div className={classes.empty}>
          <EmptyState>No messages on this topic yet</EmptyState>
        </div>
      </Sheet>

      <Sheet title="Icons" rule="One outline set, one stroke, one icon per meaning." wide>
        <div className={classes.iconGrid}>
          {Object.entries(icons).map(([name, Icon]) => (
            <Icon key={name} titleAccess={name} style={{ fontSize: iconSize.large }} />
          ))}
        </div>
      </Sheet>
    </div>
  );
}

export const Dark: StoryObj = {
  render: () => <DesignLanguage />,
  parameters: { colorScheme: "dark" },
};

export const Light: StoryObj = {
  render: () => <DesignLanguage />,
  parameters: { colorScheme: "light" },
};
