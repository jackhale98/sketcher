use std::fmt;

/// Contract errors: the request itself is malformed. Numerical trouble (non-convergence,
/// singularity, etc.) is never an error; it is reported in [`crate::SolveStatus`].
#[derive(Debug, Clone, PartialEq)]
pub enum SolverError {
    InvalidModel(String),
    WrongLength {
        what: &'static str,
        expected: usize,
        got: usize,
    },
}

impl fmt::Display for SolverError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            SolverError::InvalidModel(m) => write!(f, "invalid model: {m}"),
            SolverError::WrongLength { what, expected, got } => {
                write!(f, "{what} has length {got}, expected {expected}")
            }
        }
    }
}

impl std::error::Error for SolverError {}
