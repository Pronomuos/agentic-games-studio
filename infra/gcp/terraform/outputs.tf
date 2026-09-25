output "games_external_ip" {
  description = "Reserved regional static IP (stable across VM recreate)"
  value       = google_compute_address.games.address
}

output "ssh_hint" {
  value = "ssh ${var.ssh_user}@${google_compute_instance.games.network_interface[0].access_config[0].nat_ip}"
}

output "project_id" {
  value = var.project_id
}
