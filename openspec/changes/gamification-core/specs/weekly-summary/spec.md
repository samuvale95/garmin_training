## MODIFIED Requirements

### Requirement: Consistency is counted in active weeks
The system SHALL report the streak computed by the progress rules (active weeks, weeks with the plan done, salva-serie tokens, weeks protected by reported pain) as of the summarised week, together with the points and badges earned in that week. Planned and completed plan-session counts SHALL come from currently active programs, including for closed weeks. All recorded activities SHALL remain in the summary, including activities associated with paused programs. The narrative SHALL use the same facts as the summary.

Known limitation. Pausing a program can change the streak and badges shown for a closed week. Preserving them would require a schema migration to record when the program was paused, pending a decision by the user.

#### Scenario: Paused program in a closed week
- **WHEN** a program with sessions in a closed week is paused
- **THEN** the summary and narrative exclude those planned sessions and retain the recorded activities

#### Scenario: Fifth week in a row
- **WHEN** the summarised week and the 4 weeks before it each had at least 2 sessions, and the week before those had none
- **THEN** the streak is 5

#### Scenario: Points of the week
- **WHEN** the summarised week earned 43 points
- **THEN** the summary reports 43 points with their lines
