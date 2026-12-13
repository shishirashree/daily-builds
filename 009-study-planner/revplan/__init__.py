"""revplan: turn a syllabus and exam dates into a spaced-repetition study plan."""

from .parse import Syllabus, SyllabusError, parse
from .schedule import Plan, build_plan

__all__ = ["parse", "build_plan", "Plan", "Syllabus", "SyllabusError"]
__version__ = "1.0.0"
