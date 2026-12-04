import logging
import json
import threading
from pathlib import Path
from datetime import datetime, timezone, timedelta
 
IST = timezone(timedelta(hours=5, minutes=30))
 
BASE_DIR = Path(__file__).resolve().parent
LOG_DIR = BASE_DIR / "logs"
 
LOG_DIR.mkdir(parents=True, exist_ok=True)
 
 
class MinuteFileHandler(logging.Handler):
 
    def emit(self, record):
        try:
            now = datetime.now(IST)
 
            date_folder = LOG_DIR / now.strftime("%Y-%m-%d")
            date_folder.mkdir(parents=True, exist_ok=True)
 
            log_file = date_folder / now.strftime("%H-%M.log")
 
            message = self.format(record)
 
            with open(log_file, "a", encoding="utf-8") as file:
                file.write(message + "\n")
 
        except Exception:
            self.handleError(record)
 
 
logger = logging.getLogger("application")
logger.setLevel(logging.INFO)
logger.propagate = False
 
if not logger.handlers:
    handler = MinuteFileHandler()
    handler.setFormatter(logging.Formatter("%(message)s"))
    logger.addHandler(handler)
 
 
def write_log(step, data=None, level="INFO", request_id=None):
 
    log_data = {
        "timestamp": datetime.now(IST).isoformat(
            timespec="milliseconds"
        ),
        "level": level.upper(),
        "request_id": request_id,
        "step": step,
        "data": data
    }
 
    log_message = json.dumps(
        log_data,
        ensure_ascii=False,
        default=str
    )
 
    log_level = getattr(
        logging,
        level.upper(),
        logging.INFO
    )
 
    logger.log(log_level, log_message)