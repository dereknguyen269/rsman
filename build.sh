#!/bin/sh
set -eu
python3 embed.py
${CXX:-c++} -std=c++17 -Os -pthread main.cpp -lcurl -o restman
strip restman
