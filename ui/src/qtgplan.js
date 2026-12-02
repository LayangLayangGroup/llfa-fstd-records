// Quarterly QTG test plan per simulator, from the QRT profile (LLFA_profile.json, MQTG recorded 2026-06-09).
// Q1 = Jun-Aug, Q2 = Sep-Nov, Q3 = Dec-Feb, Q4 = Mar-May of the qualification year.
export const QTG_PLAN = {
 "TRC5000-P2834-014": {
  "Q1": [
   {
    "ref": "1b(4)",
    "test": "Normal Take-off"
   },
   {
    "ref": "1c(1)",
    "test": "Normal Climb (All Engines Operating)"
   },
   {
    "ref": "1c(2)",
    "test": "OEI 2nd Segment Climb"
   },
   {
    "ref": "1f(1)",
    "test": "Engine Acceleration"
   },
   {
    "ref": "1f(2)",
    "test": "Engine Deceleration"
   },
   {
    "ref": "2a(8a)",
    "test": "Throttle Lever vs. Engine RPM"
   },
   {
    "ref": "2c(1a)",
    "test": "Power Change Dynamics"
   },
   {
    "ref": "2c(2a1)",
    "test": "Flap Change Dynamics (Take-off)"
   },
   {
    "ref": "2c(2c1)",
    "test": "Flap Change Dynamics (Landing)"
   },
   {
    "ref": "2c(4)",
    "test": "Gear Change Dynamics (Retraction)"
   },
   {
    "ref": "2c(4)",
    "test": "Gear Change Dynamics (Extension)"
   }
  ],
  "Q2": [
   {
    "ref": "2c(5a)",
    "test": "Longitudinal Trim (Cruise)"
   },
   {
    "ref": "2c(5a)",
    "test": "Longitudinal Trim (Approach)"
   },
   {
    "ref": "2c(6)",
    "test": "Long. Manoeuvring Stability (Cruise, Left)"
   },
   {
    "ref": "2c(6)",
    "test": "Long. Manoeuvring Stability (Cruise, Right)"
   },
   {
    "ref": "2c(6)",
    "test": "Long. Manoeuvring Stability (Approach, Left)"
   },
   {
    "ref": "2c(6)",
    "test": "Long. Manoeuvring Stability (Approach, Right)"
   },
   {
    "ref": "2c(7)",
    "test": "Longitudinal Static Stability"
   },
   {
    "ref": "2c(8b1)",
    "test": "Stall Characteristics (Climb)"
   },
   {
    "ref": "2c(8b2)",
    "test": "Stall Characteristics (High Altitude)"
   },
   {
    "ref": "2c(8b3)",
    "test": "Stall Characteristics (Approach)"
   }
  ],
  "Q3": [
   {
    "ref": "2c(9)",
    "test": "Phugoid Dynamics"
   },
   {
    "ref": "2c(10)",
    "test": "Short Period Dynamics"
   },
   {
    "ref": "2d(1)",
    "test": "Minimum Control Speed Airborne"
   },
   {
    "ref": "2d(2)",
    "test": "Roll Response (Rate) 1"
   },
   {
    "ref": "2d(2)",
    "test": "Roll Response (Rate) 2"
   },
   {
    "ref": "2d(2)",
    "test": "Roll Response (Rate) 3"
   },
   {
    "ref": "2d(2)",
    "test": "Roll Response (Rate) 4"
   },
   {
    "ref": "2d(3)",
    "test": "Step Input of Roll Controller 1"
   },
   {
    "ref": "2d(3)",
    "test": "Step Input of Roll Controller 2"
   },
   {
    "ref": "2d(4)",
    "test": "Spiral Stability (Left)"
   },
   {
    "ref": "2d(4)",
    "test": "Spiral Stability (Right)"
   }
  ],
  "Q4": [
   {
    "ref": "2d(5)",
    "test": "Engine Inoperative Trim 1"
   },
   {
    "ref": "2d(5)",
    "test": "Engine Inoperative Trim 2"
   },
   {
    "ref": "2d(6)",
    "test": "Rudder Response (Left)"
   },
   {
    "ref": "2d(6)",
    "test": "Rudder Response (Right)"
   },
   {
    "ref": "2d(7c)",
    "test": "Dutch Roll 1"
   },
   {
    "ref": "2d(7c)",
    "test": "Dutch Roll 2"
   },
   {
    "ref": "2d(8)",
    "test": "Steady State Sideslip (dir 1)"
   },
   {
    "ref": "2d(8)",
    "test": "Steady State Sideslip (dir 2)"
   }
  ]
 },
 "TRC4000-C172G-31": {
  "Q1": [
   {
    "ref": "1c(1)",
    "test": "Normal Climb (All Engines Operating)"
   },
   {
    "ref": "1f(1)",
    "test": "Engine Acceleration"
   },
   {
    "ref": "1f(2)",
    "test": "Engine Deceleration"
   },
   {
    "ref": "2a(8a)",
    "test": "Throttle Lever vs. Engine RPM"
   },
   {
    "ref": "2c(1a)",
    "test": "Power Change Dynamics (Approach)"
   },
   {
    "ref": "2c(2a1)",
    "test": "Flap Change Dynamics (Take-off)"
   },
   {
    "ref": "2c(2c1)",
    "test": "Flap Change Dynamics (Landing)"
   },
   {
    "ref": "2c(5a)",
    "test": "Longitudinal Trim (Cruise)"
   },
   {
    "ref": "2c(5a)",
    "test": "Longitudinal Trim (Approach)"
   }
  ],
  "Q2": [
   {
    "ref": "2c(6a)",
    "test": "Long. Manoeuvring Stability (Cruise, Left)"
   },
   {
    "ref": "2c(6a)",
    "test": "Long. Manoeuvring Stability (Cruise, Right)"
   },
   {
    "ref": "2c(6c)",
    "test": "Long. Manoeuvring Stability (Approach, Left)"
   },
   {
    "ref": "2c(6c)",
    "test": "Long. Manoeuvring Stability (Approach, Right)"
   },
   {
    "ref": "2c(7c)",
    "test": "Longitudinal Static Stability (Approach)"
   },
   {
    "ref": "2c(8b1)",
    "test": "Stall Characteristics (Climb)"
   },
   {
    "ref": "2c(8b2)",
    "test": "Stall Characteristics (High Altitude)"
   },
   {
    "ref": "2c(8b3)",
    "test": "Stall Characteristics (Approach)"
   }
  ],
  "Q3": [
   {
    "ref": "2c(9)",
    "test": "Phugoid Dynamics (Cruise)"
   },
   {
    "ref": "2c(10)",
    "test": "Short Period Dynamics (Cruise)"
   },
   {
    "ref": "2d(2a)",
    "test": "Roll Response (Rate, Cruise) 1"
   },
   {
    "ref": "2d(2a)",
    "test": "Roll Response (Rate, Cruise) 2"
   },
   {
    "ref": "2d(2c)",
    "test": "Roll Response (Rate, Approach) 1"
   },
   {
    "ref": "2d(2c)",
    "test": "Roll Response (Rate, Approach) 2"
   },
   {
    "ref": "2d(3c)",
    "test": "Step Input of Roll Controller (Approach) 1"
   },
   {
    "ref": "2d(3c)",
    "test": "Step Input of Roll Controller (Approach) 2"
   },
   {
    "ref": "2d(4a1)",
    "test": "Spiral Stability (Cruise, Left)"
   },
   {
    "ref": "2d(4a1)",
    "test": "Spiral Stability (Cruise, Right)"
   }
  ],
  "Q4": [
   {
    "ref": "2d(6c)",
    "test": "Rudder Response (Approach, Left)"
   },
   {
    "ref": "2d(6c)",
    "test": "Rudder Response (Approach, Right)"
   },
   {
    "ref": "2d(7c)",
    "test": "Dutch Roll (Cruise)"
   },
   {
    "ref": "2d(7c)",
    "test": "Dutch Roll (Approach)"
   },
   {
    "ref": "2d(8c)",
    "test": "Steady State Sideslip (Approach, Right)"
   },
   {
    "ref": "2d(8c)",
    "test": "Steady State Sideslip (Approach, Left)"
   }
  ]
 }
};
