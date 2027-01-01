use serde::{Deserialize, Serialize};

pub const DEFAULT_WINDOW_WIDTH: f64 = 1440.0;
pub const DEFAULT_WINDOW_HEIGHT: f64 = 900.0;

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct WindowRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Deserialize)]
pub struct SavedWindowBounds {
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub width: Option<f64>,
    pub height: Option<f64>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ResolvedWindowBounds {
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub width: f64,
    pub height: f64,
}

fn is_finite(value: Option<f64>) -> Option<f64> {
    value.filter(|v| v.is_finite())
}

fn is_off_screen(x: f64, y: f64, work_area: WindowRect) -> bool {
    x > work_area.x + work_area.width
        || x < work_area.x
        || y < work_area.y
        || y > work_area.y + work_area.height
}

pub fn clamp_window_bounds_to_display(bounds: WindowRect, work_area: WindowRect) -> WindowRect {
    WindowRect {
        x: bounds.x,
        y: bounds.y,
        width: bounds.width.max(1.0).min(work_area.width),
        height: bounds.height.max(1.0).min(work_area.height),
    }
}

pub fn resolve_window_bounds(
    saved: Option<SavedWindowBounds>,
    work_area: WindowRect,
) -> ResolvedWindowBounds {
    let default = ResolvedWindowBounds {
        x: None,
        y: None,
        width: DEFAULT_WINDOW_WIDTH.min(work_area.width.max(480.0)),
        height: DEFAULT_WINDOW_HEIGHT.min(work_area.height.max(120.0)),
    };

    let Some(saved) = saved else {
        return default;
    };
    let (Some(raw_w), Some(raw_h)) = (is_finite(saved.width), is_finite(saved.height)) else {
        return default;
    };
    if raw_w < 1.0 || raw_h < 1.0 {
        return default;
    }

    let width = raw_w.min(work_area.width);
    let height = raw_h.min(work_area.height);

    match (is_finite(saved.x), is_finite(saved.y)) {
        (Some(x), Some(y)) if !is_off_screen(x, y, work_area) => ResolvedWindowBounds {
            x: Some(x),
            y: Some(y),
            width,
            height,
        },
        _ => {
            if raw_w >= work_area.width || raw_h >= work_area.height {
                default
            } else {
                ResolvedWindowBounds {
                    x: None,
                    y: None,
                    width,
                    height,
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DISPLAY: WindowRect = WindowRect {
        x: 0.0,
        y: 0.0,
        width: 1920.0,
        height: 1080.0,
    };

    #[test]
    fn defaults_when_missing_or_invalid() {
        let res = resolve_window_bounds(None, DISPLAY);
        assert_eq!(res.width, DEFAULT_WINDOW_WIDTH);
        assert_eq!(res.height, DEFAULT_WINDOW_HEIGHT);
        assert!(res.x.is_none());

        let invalid = SavedWindowBounds {
            x: Some(10.0),
            y: Some(10.0),
            width: Some(0.0),
            height: Some(600.0),
        };
        assert_eq!(resolve_window_bounds(Some(invalid), DISPLAY), res);
    }

    #[test]
    fn clamps_oversized_bounds_to_display_work_area() {
        let clamped = clamp_window_bounds_to_display(
            WindowRect {
                x: 50.0,
                y: 60.0,
                width: 3000.0,
                height: 2000.0,
            },
            DISPLAY,
        );
        assert_eq!(clamped.width, 1920.0);
        assert_eq!(clamped.height, 1080.0);
        assert_eq!(clamped.x, 50.0);
    }

    #[test]
    fn drops_off_screen_coordinates_while_preserving_size() {
        let saved = SavedWindowBounds {
            x: Some(4000.0),
            y: Some(200.0),
            width: Some(1200.0),
            height: Some(800.0),
        };
        let res = resolve_window_bounds(Some(saved), DISPLAY);
        assert_eq!(res.x, None);
        assert_eq!(res.y, None);
        assert_eq!(res.width, 1200.0);
        assert_eq!(res.height, 800.0);
    }
}
