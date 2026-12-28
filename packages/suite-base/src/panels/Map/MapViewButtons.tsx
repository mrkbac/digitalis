// SPDX-License-Identifier: MPL-2.0

import { IconButton, Tooltip } from "@mui/material";
import { type Map as MapLibreMap, NavigationControl } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import { makeStyles } from "tss-react/mui";

import { OVERLAY_TOOLBAR_BUTTON_SIZE } from "@digitalis/suite-base/components/OverlayToolbar";
import { PanelButton, usePanelButtonTitle } from "@digitalis/suite-base/components/PanelButton";
import { radius } from "@digitalis/theme";

import { MAP_BUTTONS } from "./buttons";

const useStyles = makeStyles()((theme) => ({
  // MapLibre's compass button, drawn like the bar's other buttons
  compass: {
    // MapLibre's own rules for its corners are as specific as one class more
    "&& .maplibregl-ctrl.maplibregl-ctrl-group": {
      margin: 0,
      background: "none",
      boxShadow: "none",
    },
    "&& button": {
      width: OVERLAY_TOOLBAR_BUTTON_SIZE,
      height: OVERLAY_TOOLBAR_BUTTON_SIZE,
      borderRadius: radius.control,
      "&:not(:disabled):hover": { backgroundColor: theme.palette.action.hover },
      "&:focus-visible": { outline: "1px solid currentColor", outlineOffset: -1 },
    },
  },
}));

function ViewButton(props: {
  button: PanelButton;
  disabled: boolean;
  onClick: (event: React.MouseEvent) => void;
}): React.JSX.Element {
  const { button, disabled, onClick } = props;
  const title = usePanelButtonTitle(button);
  const Icon = button.icon;
  return (
    <Tooltip title={title} placement="left">
      <span>
        <IconButton size="small" aria-label={title} disabled={disabled} onClick={onClick}>
          <Icon fontSize="small" />
        </IconButton>
      </span>
    </Tooltip>
  );
}

/** MapLibre's compass, which turns and tilts the map when dragged, inside our bar. */
function Compass({ map }: { map: MapLibreMap }): React.JSX.Element {
  const { classes } = useStyles();
  const title = usePanelButtonTitle(MAP_BUTTONS.compass);
  const hostRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const control = new NavigationControl({ showZoom: false, visualizePitch: true });
    const element = control.onAdd(map);
    const button = element.querySelector("button");
    button?.setAttribute("aria-label", title);
    button?.removeAttribute("title"); // the tooltip shows it
    hostRef.current?.append(element);
    return () => {
      control.onRemove();
    };
  }, [map, title]);
  return (
    <Tooltip title={title} placement="left">
      {/* The label belongs to the button inside, not to this wrapper */}
      <div ref={hostRef} className={classes.compass} aria-label={undefined} />
    </Tooltip>
  );
}

function zoomLimits(map: MapLibreMap): "min" | "max" | undefined {
  const zoom = map.getZoom();
  return zoom >= map.getMaxZoom() ? "max" : zoom <= map.getMinZoom() ? "min" : undefined;
}

/** Goes back to the followed topic, once the user has moved the map away from it. */
export type Recenter = { isPaused: boolean; onClick: () => void };

/** Zoom, compass, re-center and zoom to data: the part of the Map's bar that moves the view. */
export function MapViewButtons(props: {
  map: MapLibreMap;
  showZoom: boolean;
  showCompass: boolean;
  recenter: Recenter | undefined;
  onFitToData: (() => void) | undefined;
}): React.JSX.Element {
  const { map, showZoom, showCompass, recenter, onFitToData } = props;
  const [limit, setLimit] = useState(() => zoomLimits(map));
  useEffect(() => {
    const update = () => {
      setLimit(zoomLimits(map));
    };
    map.on("zoom", update);
    return () => {
      map.off("zoom", update);
    };
  }, [map]);
  return (
    <>
      {showZoom && (
        <>
          <ViewButton
            button={MAP_BUTTONS.zoomIn}
            disabled={limit === "max"}
            onClick={(event) => {
              map.zoomIn({}, { originalEvent: event.nativeEvent });
            }}
          />
          <ViewButton
            button={MAP_BUTTONS.zoomOut}
            disabled={limit === "min"}
            onClick={(event) => {
              map.zoomOut({}, { originalEvent: event.nativeEvent });
            }}
          />
        </>
      )}
      {showCompass && <Compass map={map} />}
      {recenter && (
        <ViewButton
          button={MAP_BUTTONS.recenter}
          disabled={!recenter.isPaused}
          onClick={recenter.onClick}
        />
      )}
      <ViewButton
        button={MAP_BUTTONS.zoomToData}
        disabled={!onFitToData}
        onClick={() => {
          onFitToData?.();
        }}
      />
    </>
  );
}
