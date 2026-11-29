#include <LiquidCrystal.h>

LiquidCrystal lcd(8, 9, 4, 5, 6, 7);

const int LED_PIN = 11;

void setup() {
    pinMode(LED_PIN, OUTPUT);
    digitalWrite(LED_PIN, LOW);

    lcd.begin(16, 2);

    Serial.begin(9600);
}

void loop() {
    if (Serial.available() > 0) {
        String command = Serial.readStringUntil('\n');
        command.trim();

        if (command == "ON") {
            digitalWrite(LED_PIN, HIGH);
            Serial.println("LED ON");
        } else if (command == "OFF") {
            digitalWrite(LED_PIN, LOW);
            Serial.println("LED OFF");
        } else if (command == "JARVIS_ONLINE") {
            lcd.clear();
            lcd.setCursor(0, 0);
            lcd.print("JARVIS ONLINE");

            lcd.setCursor(0, 1);
            lcd.print("Say \"Jarvis\"");
        } else if (command == "JARVIS_OFFLINE") {
            lcd.clear();
            digitalWrite(LED_PIN, LOW);
        } else if (command == "JARVIS_LISTENING") {
            lcd.clear();
            lcd.setCursor(0, 0);
            lcd.print("LISTENING...");

            lcd.setCursor(0, 1);
            lcd.print("Speak now");
        } else if (command == "JARVIS_THINKING") {
            lcd.clear();
            lcd.setCursor(0, 0);
            lcd.print("THINKING...");

            lcd.setCursor(0, 1);
            lcd.print("Please wait");
        } else if (command == "JARVIS_SPEAKING") {
            lcd.clear();
            lcd.setCursor(0, 0);
            lcd.print("SPEAKING...");

            lcd.setCursor(0, 1);
            lcd.print("Response ready");
        }
    }
}
