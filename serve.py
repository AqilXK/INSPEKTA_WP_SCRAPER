"""Production entry point: serve the dashboard with waitress.

Usage:  python serve.py
"""
from app import app, load_existing_data, start_automation_scheduler

load_existing_data()
start_automation_scheduler()

if __name__ == "__main__":
    import os

    from waitress import serve

    host = os.environ.get("HOST", "0.0.0.0")
    port = int(os.environ.get("INSPEKTA_API_PORT", "5001"))
    print(f"Serving dashboard on http://{host}:{port} (waitress)")
    serve(app, host=host, port=port, threads=8)
