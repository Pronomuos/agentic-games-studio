variable "enable_game_runtime" {
  type    = bool
  default = false
}
variable "runtime_ssh_cidr_allow" {
  type    = string
  default = "127.0.0.1/32"
}
resource "google_compute_network" "runtime" {
  count                   = var.enable_game_runtime ? 1 : 0
  name                    = "${var.instance_name}-runtime"
  auto_create_subnetworks = false
}
resource "google_compute_subnetwork" "runtime" {
  count         = var.enable_game_runtime ? 1 : 0
  name          = "${var.instance_name}-runtime"
  ip_cidr_range = "10.88.0.0/24"
  region        = var.region
  network       = google_compute_network.runtime[0].id
}
resource "google_compute_address" "runtime" {
  count  = var.enable_game_runtime ? 1 : 0
  name   = "${var.instance_name}-runtime"
  region = var.region
}
resource "google_service_account" "runtime" {
  count        = var.enable_game_runtime ? 1 : 0
  account_id   = "flumen-game-runtime"
  display_name = "Game runtime without project roles"
}
resource "google_compute_firewall" "runtime_web" {
  count         = var.enable_game_runtime ? 1 : 0
  name          = "${var.instance_name}-runtime-web"
  network       = google_compute_network.runtime[0].id
  source_ranges = ["0.0.0.0/0"]
  allow {
    protocol = "tcp"
    ports    = ["80", "443"]
  }
}
resource "google_compute_firewall" "runtime_ssh" {
  count         = var.enable_game_runtime ? 1 : 0
  name          = "${var.instance_name}-runtime-ssh"
  network       = google_compute_network.runtime[0].id
  source_ranges = [var.runtime_ssh_cidr_allow]
  allow {
    protocol = "tcp"
    ports    = ["22"]
  }
}
resource "google_compute_instance" "runtime" {
  # Bootstrap changes must never replace a node with live matches implicitly.
  lifecycle { prevent_destroy = true }
  count        = var.enable_game_runtime ? 1 : 0
  name         = "${var.instance_name}-runtime"
  machine_type = "e2-standard-4"
  zone         = var.zone
  boot_disk {
    initialize_params {
      image = "debian-cloud/debian-12"
      size  = 50
    }
  }
  network_interface {
    subnetwork = google_compute_subnetwork.runtime[0].id
    access_config { nat_ip = google_compute_address.runtime[0].address }
  }
  service_account {
    email  = google_service_account.runtime[0].email
    scopes = []
  }
  metadata                = { ssh-keys = "${var.ssh_user}:${trimspace(var.ssh_public_key)}" }
  metadata_startup_script = file("${path.module}/runtime-startup.sh")
}
output "games_runtime_external_ip" {
  value = try(google_compute_address.runtime[0].address, "")
}
